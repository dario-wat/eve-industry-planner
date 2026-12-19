import { DataTypes, Model, Sequelize } from 'sequelize';

/** A broker fee or structure tax journal entry tied to the market order that paid it. */
export class OrderFee extends Model {
  declare journal_id: number;
  declare character_id: number;
  declare date: string;
  declare order_id: number;
  declare type_id: number;
  declare is_buy: boolean;
  declare location_id: number;
  /** The order's price from this fee on: an order is only repriced by a modify, which pays one. */
  declare price: number;
  declare volume_total: number;
  declare amount: number;
}

export const orderFeeModelDefine = (sequelize: Sequelize) =>
  OrderFee.init(
    {
      journal_id: {
        type: DataTypes.BIGINT,
        primaryKey: true,
      },
      character_id: DataTypes.BIGINT,
      date: DataTypes.STRING(20),
      order_id: DataTypes.BIGINT,
      type_id: DataTypes.INTEGER,
      is_buy: DataTypes.BOOLEAN,
      location_id: DataTypes.BIGINT,
      price: DataTypes.DOUBLE,
      volume_total: DataTypes.BIGINT,
      amount: DataTypes.DOUBLE,
    },
    {
      sequelize,
      modelName: OrderFee.name,
      tableName: 'derived_order_fee',
      timestamps: false,
      indexes: [
        { fields: ['character_id', 'date'] },
        { fields: ['order_id'] },
      ],
    },
  );
