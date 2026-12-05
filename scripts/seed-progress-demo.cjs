const { createHash } = require('node:crypto');
const { existsSync } = require('node:fs');
const { MongoClient, ObjectId } = require('mongodb');
const bcrypt = require('bcrypt');

const database = process.env.MONGODB_NAME || 'personal';
const username = process.env.MONGODB_USER;
const password = process.env.MONGODB_PWD;
const demoPassword = 'Progresso2026!';
const minute = 60_000;

function demoId(key) {
  return new ObjectId(createHash('sha256').update(`mypersonal-progress-demo:${key}`).digest('hex').slice(0, 24));
}

function exercise(key, name, series, repetitions, type) {
  return { id: demoId(key).toString(), name, series, repetitions, type, rest: 60 };
}

const workouts = [
  {
    key: 'A', name: 'Treino A · Peito e tríceps',
    exercises: [
      exercise('supino', 'Supino reto com barra', 4, 10, 'CHEST'),
      exercise('crucifixo', 'Crucifixo com halteres', 3, 12, 'CHEST'),
      exercise('triceps', 'Tríceps na polia', 3, 12, 'TRICEPS'),
    ],
  },
  {
    key: 'B', name: 'Treino B · Pernas e glúteos',
    exercises: [
      exercise('agachamento', 'Agachamento livre', 4, 10, 'LEGS'),
      exercise('leg-press', 'Leg press', 3, 12, 'LEGS'),
      exercise('passada', 'Passada com halteres', 3, 10, 'LEGS'),
    ],
  },
  {
    key: 'C', name: 'Treino C · Costas e bíceps',
    exercises: [
      exercise('remada', 'Remada baixa', 4, 10, 'BACK'),
      exercise('puxada', 'Puxada na frente', 3, 12, 'BACK'),
      exercise('rosca', 'Rosca direta', 3, 12, 'BICEPS'),
    ],
  },
];

const demoAccounts = [
  { key: 'personal', name: 'Marina Duarte', sessions: [
    [0, 1, 48, [65, 14, 25], 'INTENSA'],
    [1, 3, 51, [75, 130, 20], 'MODERADA'],
    [2, 5, 46, [45, 50, 20], 'MODERADA'],
    [0, 8, 47, [62.5, 14, 22.5], 'MODERADA'],
  ] },
  { key: 'ana', name: 'Ana Lima', sessions: [
    [0, 1, 44, [32.5, 9, 15], 'INTENSA', 'Consegui subir a carga no supino e mantive a execução até a última série.'],
    [1, 3, 52, [47.5, 95, 12], 'MODERADA'],
    [2, 5, 46, [27.5, 32.5, 12], 'MODERADA'],
    [0, 8, 43, [30, 8, 15], 'MODERADA'],
    [1, 10, 49, [45, 90, 10], 'INTENSA'],
    [0, 15, 41, [27.5, 8, 12.5], 'MODERADA'],
    [2, 17, 39, [25, 30, 10], 'LEVE'],
    [0, 22, 40, [25, 7, 12.5], 'MODERADA'],
  ] },
  { key: 'lucas', name: 'Lucas Reis', sessions: [
    [1, 2, 53, [55, 100, 12], 'INTENSA'],
    [2, 4, 44, [30, 35, 12], 'MODERADA'],
    [1, 9, 55, [52.5, 95, 12], 'MODERADA'],
  ] },
];

async function insertDemo() {
  if (!existsSync('/.dockerenv') || process.env.MONGODB_HOST !== 'personal_mongo'
      || process.env.MONGODB_URI || process.env.NODE_ENV === 'production' || !username || !password) {
    throw new Error('Execute este script somente no container personal_app do Docker Compose local.');
  }

  const client = new MongoClient('mongodb://personal_mongo:27017', { auth: { username, password } });
  const db = client.db(database);
  const personalId = demoId('personal').toString();
  const passwordHash = await bcrypt.hash(demoPassword, 10);
  const today = new Date();

  try {
    for (const { key, name, sessions } of demoAccounts) {
      const executorId = demoId(key).toString();
      const isPersonal = key === 'personal';
      const studentId = isPersonal ? null : executorId;
      const type = isPersonal ? 'PERSONAL' : 'STUDENT';

      await db.collection('users').updateOne({ _id: demoId(key) }, { $setOnInsert: {
        name, email: `progresso.${key}@example.test`, password: passwordHash, type,
        phone: '', blocked: false, ...(studentId ? { personal_id: personalId } : {}),
      } }, { upsert: true });

      for (const workout of workouts) {
        const trainingId = demoId(`training-${key}-${workout.key}`);
        await db.collection('trainings').updateOne({ _id: trainingId }, { $setOnInsert: {
          name: workout.name, exercises: workout.exercises, show_to_student: !isPersonal,
          personal_id: personalId, student_id: studentId,
        } }, { upsert: true });
      }

      for (const [index, daysAgo, minutes, loads, intensity, feedback] of sessions) {
        const workout = workouts[index];
        const finishedAt = new Date(today);
        finishedAt.setUTCDate(today.getUTCDate() - daysAgo);
        finishedAt.setUTCHours(21, 20, 0, 0);
        const startedAt = new Date(finishedAt.getTime() - minutes * minute);
        const completedSeries = workout.exercises.flatMap((item, position) =>
          Array.from({ length: item.series }, (_, set) => ({
            exercise_id: item.id,
            series: set + 1,
            load: set === 0 ? loads[position] - 2.5 : loads[position],
            completed_at: new Date(startedAt.getTime() + (position * 12 + set * 3 + 4) * minute),
          })),
        );

        await db.collection('trainingprogresses').updateOne({ _id: demoId(`progress-${key}-${daysAgo}`) }, { $setOnInsert: {
          training_id: demoId(`training-${key}-${workout.key}`).toString(),
          name: workout.name, exercises: workout.exercises, completed_series: completedSeries,
          personal_id: personalId, student_id: studentId, executor_id: executorId, executor_type: type,
          started_at: startedAt, finished_at: finishedAt, finish_status: intensity, finish_feedback: feedback ?? null,
        } }, { upsert: true });
      }
    }
    console.log('Dados de Progresso criados para Marina Duarte, Ana Lima e Lucas Reis.');
  } finally {
    await client.close();
  }
}

insertDemo().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
