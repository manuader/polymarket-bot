"""add dual scoring columns to signals

Revision ID: b7e2a3d1f890
Revises: 4f4f87f96246
Create Date: 2026-04-17 12:00:00.000000
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'b7e2a3d1f890'
down_revision: Union[str, None] = '4f4f87f96246'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('signals', sa.Column('insider_score', sa.Integer(), nullable=True))
    op.add_column('signals', sa.Column('insider_confidence', sa.Float(), nullable=True))
    op.add_column('signals', sa.Column('profitability_score', sa.Integer(), nullable=True))
    op.add_column('signals', sa.Column('profitability_confidence', sa.Float(), nullable=True))


def downgrade() -> None:
    op.drop_column('signals', 'profitability_confidence')
    op.drop_column('signals', 'profitability_score')
    op.drop_column('signals', 'insider_confidence')
    op.drop_column('signals', 'insider_score')
