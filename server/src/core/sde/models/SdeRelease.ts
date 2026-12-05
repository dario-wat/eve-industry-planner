import { Sequelize, DataTypes, Model } from 'sequelize';

/*
 * The SDE release currently loaded into the sde_* tables. One row, written by
 * `npm run load-sde` and swapped in together with the data it describes.
 */

export class SdeRelease extends Model {
  declare release: string;
  declare build_number: number;
  declare release_date: Date;
  declare loaded_at: Date;
}

export const sdeReleaseModelDefine = (sequelize: Sequelize) =>
  SdeRelease.init(
    {
      release: {
        type: DataTypes.STRING(32),
        primaryKey: true,
      },
      build_number: {
        type: DataTypes.INTEGER,
        allowNull: false,
      },
      release_date: {
        type: DataTypes.DATE,
        allowNull: false,
      },
      loaded_at: {
        type: DataTypes.DATE,
        allowNull: false,
      },
    },
    {
      sequelize,
      modelName: SdeRelease.name,
      tableName: 'sde_release',
      timestamps: false,
    },
  );
