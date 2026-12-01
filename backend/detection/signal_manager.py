"""
Signal Manager: orchestrates the full detection pipeline.
  Trade → Heuristic Filter → AI Analyzer → Signal creation/deduplication.
Computes composite scores and manages signal lifecycle.
"""

import asyncio
from datetime import datetime, timedelta, timezone

import structlog
from sqlalchemy import select, and_, func

from config import get_settings
from db.database import async_session
from db.models import Trade, Signal, Market, Wallet
from detection.heuristic_filter import evaluate_trade, RuleHit
from detection.ai_analyzer import analyze_with_ai
from activity import log_activity

log = structlog.get_logger()
settings = get_settings()

# Queue for trades to evaluate
trade_queue: asyncio.Queue = asyncio.Queue(maxsize=5000)


def compute_composite_score(
    hits: list[RuleHit],
    ai_result: dict | None,
) -> tuple[int, float, str]:
    """
    Compute final score combining heuristic hits and AI analysis.
    Returns (score, confidence, recommendation).

    Scoring logic:
    - Base: highest heuristic priority
    - +1 if multiple rules triggered
    - +1 if AI score > heuristic score
    - -2 if AI says SKIP
    - Confidence: AI confidence if available, else 0.5
    """
    if not hits:
        return 1, 0.0, "SKIP"

    # Base score from heuristics
    base_score = max(h.priority for h in hits)

    # Bonus for multiple rules
    if len(hits) >= 2:
        base_score += 1
    if len(hits) >= 4:
        base_score += 1

    confidence = 0.5
    recommendation = "HOLD"

    if ai_result:
        ai_insider = ai_result.get("insider_score", 5)
        ai_profit = ai_result.get("profitability_score", 5)
        ai_insider_conf = ai_result.get("insider_confidence", ai_result.get("confidence", 0.5))
        ai_profit_conf = ai_result.get("profitability_confidence", ai_insider_conf)
        ai_rec = ai_result.get("recommendation", "HOLD")

        # Use the higher of the two AI scores as primary driver
        best_ai_score = max(ai_insider, ai_profit)

        # Blend heuristic and AI scores
        if best_ai_score > base_score:
            base_score += 1
        elif best_ai_score < base_score - 2:
            base_score -= 1

        # AI recommendation modifiers
        if ai_rec == "STRONG_BUY":
            base_score += 1
        elif ai_rec == "SKIP":
            base_score -= 2

        confidence = max(ai_insider_conf, ai_profit_conf)
        recommendation = ai_rec

        # If news justifies the movement, reduce score
        if ai_result.get("news_justification"):
            base_score -= 2

    # Clamp
    final_score = max(1, min(10, base_score))

    # Without AI, never recommend buying — needs AI confirmation
    if not ai_result:
        confidence = 0.3
        recommendation = "HOLD"

    return final_score, confidence, recommendation


async def is_duplicate_signal(market_id: str, signal_type: str, hours: int = 4) -> bool:
    """Check if a similar signal was already created recently."""
    async with async_session() as session:
        cutoff = datetime.now(timezone.utc) - timedelta(hours=hours)
        result = await session.execute(
            select(func.count(Signal.id)).where(
                and_(
                    Signal.market_id == market_id,
                    Signal.signal_type == signal_type,
                    Signal.detected_at >= cutoff,
                    Signal.status == "active",
                )
            )
        )
        count = result.scalar_one()
        return count > 0


async def create_signal(
    hits: list[RuleHit],
    ai_result: dict | None,
    market: Market,
) -> Signal | None:
    """Create a signal from rule hits and AI analysis."""
    if not hits:
        return None

    # Check for duplicates
    primary_type = hits[0].rule_name
    if await is_duplicate_signal(market.condition_id, primary_type):
        log.info("signal_deduplicated", market=market.condition_id[:12], type=primary_type)
        return None

    score, confidence, recommendation = compute_composite_score(hits, ai_result)

    # Aggregate data from hits
    all_wallets = list(set(w for h in hits for w in h.trigger_wallets if w))
    all_trade_ids = list(set(tid for h in hits for tid in h.trigger_trade_ids))
    total_volume = sum(h.total_suspicious_volume for h in hits)
    direction = hits[0].direction

    # Market price at detection
    market_price = None
    if market.outcome_prices:
        if direction == "YES" and len(market.outcome_prices) > 0:
            market_price = market.outcome_prices[0]
        elif direction == "NO" and len(market.outcome_prices) > 1:
            market_price = market.outcome_prices[1]

    # Time to resolution
    time_to_res = None
    if market.end_date:
        end = market.end_date
        if end.tzinfo is None:
            end = end.replace(tzinfo=timezone.utc)
        time_to_res = end - datetime.now(timezone.utc)

    # AI-derived fields
    analysis = ai_result.get("investigation_report", ai_result.get("reasoning", "")) if ai_result else ""
    web_context = ""
    key_findings = []
    if ai_result:
        key_findings = ai_result.get("key_findings", [])
        event = ai_result.get("upcoming_event")
        event_date = ai_result.get("upcoming_event_date")
        if event:
            web_context = f"Upcoming event: {event}"
            if event_date:
                web_context += f" (date: {event_date})"

    signal_type = "+".join(h.rule_name for h in hits)

    async with async_session() as session:
        signal = Signal(
            market_id=market.condition_id,
            signal_type=signal_type,
            score=score,
            direction=direction,
            confidence=confidence,
            insider_score=ai_result.get("insider_score") if ai_result else None,
            insider_confidence=ai_result.get("insider_confidence") if ai_result else None,
            profitability_score=ai_result.get("profitability_score") if ai_result else None,
            profitability_confidence=ai_result.get("profitability_confidence") if ai_result else None,
            analysis=analysis,
            trigger_wallets=all_wallets,
            trigger_trade_ids=all_trade_ids,
            total_suspicious_volume=total_volume,
            market_price_at_detection=market_price,
            time_to_resolution=time_to_res,
            web_context=web_context,
            key_findings=key_findings,
            recommendation=recommendation,
            status="active",
        )
        session.add(signal)
        await session.commit()
        await session.refresh(signal)

        log.warning(
            "signal_created",
            signal_id=signal.id,
            market=market.condition_id[:12],
            question=market.question[:60] if market.question else "",
            score=score,
            confidence=confidence,
            direction=direction,
            rules=signal_type,
            recommendation=recommendation,
            volume=total_volume,
        )

        # Log to activity feed
        await log_activity(
            event_type="signal_detected",
            severity="alert" if score >= 7 else "warning",
            title=f"Signal score {score}: {market.question[:80] if market.question else market.condition_id[:12]}",
            detail=f"Rules: {signal_type}. Direction: {direction}. Confidence: {confidence:.0%}. Recommendation: {recommendation}. {analysis}",
            market_id=market.condition_id,
            signal_id=signal.id,
            metadata={
                "score": score,
                "confidence": confidence,
                "direction": direction,
                "recommendation": recommendation,
                "rules": signal_type.split("+"),
                "volume": total_volume,
                "wallets": all_wallets[:5],
                "key_findings": key_findings,
            },
        )

        return signal


async def process_trade(trade: Trade) -> Signal | None:
    """Full detection pipeline for a single trade."""
    # Skip if there's already a recent signal for this market (avoid duplicate evaluations)
    async with async_session() as session:
        cutoff = datetime.now(timezone.utc) - timedelta(hours=1)
        existing = await session.execute(
            select(func.count(Signal.id)).where(
                and_(
                    Signal.market_id == trade.market_id,
                    Signal.detected_at >= cutoff,
                )
            )
        )
        if existing.scalar_one() > 0:
            return None

    # Step 1: Heuristic filter
    hits, rule_results = await evaluate_trade(trade)
    if not hits:
        await log_activity(
            event_type="trade_evaluated",
            severity="info",
            title=f"${trade.usd_value:,.0f} evaluated — no rules matched",
            detail=f"Market: {trade.market_id[:16]} | Wallet: {(trade.taker_address or 'unknown')[:16]}... | Price: {trade.price:.3f} | {trade.outcome}",
            market_id=trade.market_id,
            metadata={
                "usd_value": trade.usd_value,
                "price": trade.price,
                "outcome": trade.outcome,
                "side": trade.side,
                "wallet": trade.taker_address or "",
                "rule_results": rule_results,
            },
        )
        return None

    await log_activity(
        event_type="trade_flagged",
        severity="warning",
        title=f"Trade ${trade.usd_value:,.0f} flagged by {len(hits)} rule(s)",
        detail=f"Market: {trade.market_id[:16]}. Rules: {', '.join(h.rule_name for h in hits)}. Wallet: {(trade.taker_address or 'unknown')[:12]}...",
        market_id=trade.market_id,
        metadata={
            "usd_value": trade.usd_value,
            "rules": [h.rule_name for h in hits],
            "rule_results": rule_results,
        },
    )

    # Step 2: Load market and wallet data for AI analysis
    async with async_session() as session:
        market_result = await session.execute(
            select(Market).where(Market.condition_id == trade.market_id)
        )
        market = market_result.scalar_one_or_none()
        if not market:
            return None

        # Wallet profiles are already cached in DB from the heuristic step
        # (profile_wallet_from_api was called by each rule that needed it)
        all_wallet_addrs = list(set(w for h in hits for w in h.trigger_wallets if w))
        wallets = []
        for addr in all_wallet_addrs:
            w_result = await session.execute(
                select(Wallet).where(Wallet.address == addr)
            )
            w = w_result.scalar_one_or_none()
            if w:
                wallets.append(w)

    # Step 3: AI analysis (only for high-priority hits)
    max_priority = max(h.priority for h in hits)
    ai_result = None
    if max_priority >= 6:  # Only invoke AI for medium+ priority
        ai_result = await analyze_with_ai(hits, market, wallets)

    # Step 4: Create signal
    signal = await create_signal(hits, ai_result, market)

    # Step 5: Open paper trade only if AI confirms with strong scores
    if signal and ai_result is not None:
        insider_ok = (ai_result.get("insider_score", 0) >= 7 and ai_result.get("insider_confidence", 0) >= 0.5)
        profit_ok = (ai_result.get("profitability_score", 0) >= 7 and ai_result.get("profitability_confidence", 0) >= 0.5)
        if insider_ok or profit_ok:
            from trading.paper_engine import process_signal
            await process_signal(signal)
    elif signal and ai_result is None:
        await log_activity(
            event_type="trade_skipped",
            severity="warning",
            title=f"Paper trade skipped — AI analysis unavailable",
            detail=f"Signal score {signal.score} for {market.question[:60] if market.question else signal.market_id[:16]}. AI must confirm before trading.",
            market_id=signal.market_id,
            signal_id=signal.id,
        )

    return signal


async def run_detection_engine():
    """Main detection loop: processes trades from the queue."""
    log.info("detection_engine_starting")

    while True:
        try:
            trade = await trade_queue.get()
            signal = await process_trade(trade)
            trade_queue.task_done()
        except Exception as e:
            log.error("detection_engine_error", error=str(e))
            await asyncio.sleep(1)


async def scan_recent_trades():
    """Scan recent large trades for signals (catch-up on startup)."""
    async with async_session() as session:
        cutoff = datetime.now(timezone.utc) - timedelta(hours=1)
        result = await session.execute(
            select(Trade)
            .where(
                and_(
                    Trade.timestamp >= cutoff,
                    Trade.usd_value >= settings.min_trade_usd,
                )
            )
            .order_by(Trade.timestamp.desc())
            .limit(100)
        )
        trades = result.scalars().all()

    log.info("scanning_recent_trades", count=len(trades))
    for trade in trades:
        try:
            await process_trade(trade)
        except Exception as e:
            log.error("scan_trade_error", trade_id=trade.id, error=str(e))
