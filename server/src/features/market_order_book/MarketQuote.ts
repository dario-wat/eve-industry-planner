import { DataTypes, Model, Sequelize } from 'sequelize';

/**
 * Best price, order count, and depth for one side of a candidate type's book at
 * a trade location. A row is written only when the quote changed from the last
 * row for that side, so each row holds until the next one. best_price is null
 * when the side went empty. Kept indefinitely.
 */
export class MarketQuote extends Model {
  declare type_id: number;
  declare location_id: number;
  declare is_buy: boolean;
  declare observed_at: Date;
  declare best_price: number | null;
  declare order_count: number;
  /** Units within 1% of the best price. */
  declare depth_1pct: number;
  /** Units within 5% of the best price. */
  declare depth_5pct: number;
}

export const marketQuoteModelDefine = (sequelize: Sequelize) =>
  MarketQuote.init(
    {
      type_id: {
        type: DataTypes.INTEGER,
        primaryKey: true,
      },
      location_id: {
        type: DataTypes.BIGINT,
        primaryKey: true,
      },
      is_buy: {
        type: DataTypes.BOOLEAN,
        primaryKey: true,
      },
      observed_at: {
        type: DataTypes.DATE,
        primaryKey: true,
      },
      best_price: DataTypes.DOUBLE,
      order_count: DataTypes.INTEGER,
      depth_1pct: DataTypes.BIGINT,
      depth_5pct: DataTypes.BIGINT,
    },
    {
      sequelize,
      modelName: MarketQuote.name,
      tableName: 'derived_market_quote',
      timestamps: false,
      indexes: [
        { fields: ['type_id', 'location_id', 'is_buy', 'observed_at'] },
      ],
    },
  );
