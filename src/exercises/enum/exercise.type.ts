export enum  EXERCISE_TYPE {
  CHEST = "Peito",
  BACK = "Costas",
  LEGS = "Pernas",
  SHOULDERS = "Ombros",
  BICEPS = "Biceps",
  TRICEPS = "Triceps",
  FOREARMS = "Antebraços",
  ABS = "Abdomem",
  GLUTES = "Gluteos",
  CALVES = "Panturrilhas",
  CARDIO = "Cardio",
  MOBILITY = "Mobilidade",
}

export type ExerciseCategory = EXERCISE_TYPE | keyof typeof EXERCISE_TYPE;
