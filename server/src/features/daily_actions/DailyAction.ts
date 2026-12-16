import { DataTypes, Model, Sequelize } from 'sequelize';
import { OrderAction, OrderActionFlag, OrderActionReason } from '@internal/shared';

/**
 * What the daily action list advised, kept to judge it later. The first advice of each kind per
 * order and UTC day stays, so the hold that follows a reprice does not replace it.
 */
export class DailyAction extends Model {
  declare day: string;
  declare order_id: number;
  declare action: OrderAction;
  declare decided_at: Date;
  declare character_id: number;
  declare type_id: number;
  declare is_buy: boolean;
  declare reason: OrderActionReason;
  declare flags: OrderActionFlag[];
  declare price: number;
  declare best_price: number | null;
  declare volume_remain: number;
  declare capital: number;
  declare units_ahead: number | null;
  declare days_to_fill: number | null;
  declare profit: number | null;
  declare new_price: number | null;
  declare new_days_to_fill: number | null;
  declare new_profit: number | null;
  declare fee: number | null;
  declare gain: number | null;
}

export const dailyActionModelDefine = (sequelize: Sequelize) =>
  DailyAction.init(
    {
      day: {
        type: DataTypes.DATEONLY,
        primaryKey: true,
      },
      order_id: {
        type: DataTypes.BIGINT,
        primaryKey: true,
      },
      action: {
        type: DataTypes.STRING(16),
        primaryKey: true,
      },
      decided_at: {
        type: DataTypes.DATE,
        allowNull: false,
      },
      character_id: {
        type: DataTypes.INTEGER,
        allowNull: false,
      },
      type_id: {
        type: DataTypes.INTEGER,
        allowNull: false,
      },
      is_buy: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
      },
      reason: {
        type: DataTypes.STRING(32),
        allowNull: false,
      },
      flags: DataTypes.JSON,
      price: DataTypes.DOUBLE,
      best_price: DataTypes.DOUBLE,
      volume_remain: DataTypes.BIGINT,
      capital: DataTypes.DOUBLE,
      units_ahead: DataTypes.BIGINT,
      days_to_fill: DataTypes.DOUBLE,
      profit: DataTypes.DOUBLE,
      new_price: DataTypes.DOUBLE,
      new_days_to_fill: DataTypes.DOUBLE,
      new_profit: DataTypes.DOUBLE,
      fee: DataTypes.DOUBLE,
      gain: DataTypes.DOUBLE,
    },
    {
      sequelize,
      modelName: DailyAction.name,
      tableName: 'derived_daily_action',
      timestamps: false,
    },
  );
