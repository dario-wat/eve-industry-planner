import { Sequelize } from 'sequelize';

/** A model's Sequelize instance, which is only set once the model is initialized. */
export function requireSequelize(model: { name: string; sequelize?: Sequelize }): Sequelize {
  if (model.sequelize === undefined) {
    throw new Error(`${model.name} model is not initialized`);
  }
  return model.sequelize;
}
