import { DataTypes, Model, Sequelize } from 'sequelize';

/**
 * The order on top of one side of a candidate type's book at a trading station, written only
 * when it changes, so each row holds until the next. Buy side counts every buy order a seller
 * at the station can fill. order_id and price are null when the side went empty. Kept 90 days.
 */
export class MarketTopChange extends Model {
  declare type_id: number;
  /** The trading station. A ranged buy order on top may sit elsewhere. */
  declare location_id: number;
  declare is_buy: boolean;
  declare observed_at: Date;
  declare order_id: number | null;
  declare price: number | null;
  /** See TopChangeCause. */
  declare cause: string;
  /** The order on top was listed since the last poll. Null on rows from before 6 Dec 2026. */
  declare new_order: boolean | null;
}

export const marketTopChangeModelDefine = (sequelize: Sequelize) =>
  MarketTopChange.init(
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
      order_id: DataTypes.BIGINT,
      price: DataTypes.DOUBLE,
      cause: DataTypes.STRING(8),
      new_order: DataTypes.BOOLEAN,
    },
    {
      sequelize,
      modelName: MarketTopChange.name,
      tableName: 'derived_market_top_change',
      timestamps: false,
      indexes: [{ fields: ['observed_at'] }],
    },
  );
