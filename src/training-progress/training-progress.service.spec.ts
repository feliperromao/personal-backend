import { Test, TestingModule } from '@nestjs/testing';
import { TrainingProgressService } from './training-progress.service';
import { TrainingProgress, TrainingProgressSchema } from '@src/@infra/models/training-progress/mongoose/training-progress.model';
import { Model, Types } from 'mongoose';
import TrainingProgressRepository from '@src/@infra/repository/training-progress/training-progress.repository';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongooseModule, getModelToken } from '@nestjs/mongoose';
import TrainingsRepository from '@src/@infra/repository/trainings/training.repository';
import { Training, TrainingSchema } from '@src/@infra/models/training/mongoose/training.model';
import { FINISH_STATUS } from './enum/finish-status.enum';
import { EXERCISE_TYPE } from '@src/exercises/enum/exercise.type';
import { USER_TYPE } from '@src/users/enum/user.type';
import { ExerciseVideoResolver } from '@src/exercises/exercise-video-resolver.service';
import { TrainingsService } from '@src/trainings/trainings.service';
import { UsersService } from '@src/users/users.service';

let mongod: MongoMemoryServer;

describe('TrainingProgressService', () => {
  let service: TrainingProgressService;
  let repository: TrainingProgressRepository;
  let trainingRepository: TrainingsRepository;
  let model: Model<TrainingProgress>;
  let trainingModel: Model<Training>;
  let module: TestingModule;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
  });

  beforeEach(async () => {
    module = await Test.createTestingModule({
      imports: [
        MongooseModule.forRootAsync({
          useFactory: async () => ({
            uri: mongod.getUri(),
          }),
        }),
        MongooseModule.forFeature([{ name: TrainingProgress.name, schema: TrainingProgressSchema }]),
        MongooseModule.forFeature([{ name: Training.name, schema: TrainingSchema }]),
      ],
      providers: [
        TrainingProgressService, TrainingProgressRepository, TrainingsRepository, TrainingsService,
        { provide: ExerciseVideoResolver, useValue: { resolve: async (item) => item } },
        {
          provide: UsersService,
          useValue: {
            findById: async (id: string) => ({
              id,
              type: USER_TYPE.STUDENT,
              personal_id: { '123': 'XXX', 'student-1': 'personal-1', 'student-123': 'personal-123', 'student-owner': 'personal-123' }[id],
            }),
          },
        },
      ],
    }).compile();

    service = module.get<TrainingProgressService>(TrainingProgressService);
    repository = module.get<TrainingProgressRepository>(TrainingProgressRepository);
    trainingRepository = module.get<TrainingsRepository>(TrainingsRepository);
    model = module.get<Model<TrainingProgress>>(getModelToken('TrainingProgress'));
    trainingModel = module.get<Model<Training>>(getModelToken('Training'));
    await model.deleteMany({});
    await trainingModel.deleteMany({});
  });

  afterEach(async () => module?.close());
  afterAll(async () => mongod?.stop());

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it("should throws if training not exists when try start a training", async () => {
    await expect(service.startTraining("6719412f0024cd0c7a0bb59c", "student-123", USER_TYPE.STUDENT)).rejects.toThrow("Training not found");
  });

  it("should throws if training not exists when try finish a training", async () => {
    await expect(service.finishTraining("6719412f0024cd0c7a0bb59c", FINISH_STATUS.MUITO_INTENSA, "student-123")).rejects.toThrow("TrainingProgress not found");
  })

  it("should throws if training not exists when try cancel a training", async () => {
    await expect(service.cancelTraining("6719412f0024cd0c7a0bb59c", "student-123")).rejects.toThrow("TrainingProgress not found");
  })

  it("should start a training", async () => {
    const trainingData = {
      name: "Test",
      description: "Test description",
      show_to_student: true,
      student_id: "123",
      personal_id: "XXX",
      exercises: [
        {
          id: "1",
          name: "Exercise 1",
          personal_id: "XXX",
          instructions: "Instructions 1",
          type: EXERCISE_TYPE.BACK,
          video: "video_url",
          rest: 60,
          series: 3
        }, {
          id: "2",
          name: "Exercise 2",
          personal_id: "XXX",
          instructions: "Instructions 2",
          type: EXERCISE_TYPE.BACK,
          video: "video_url",
          rest: 60,
          series: 4
        }]
    }
    const training = await trainingRepository.create(trainingData);
    const trainingProgress = await service.startTraining(training._id.toString(), "123", USER_TYPE.STUDENT);
    expect(trainingProgress).toBeDefined();
    expect(trainingProgress.training_id).toEqual(training._id.toString());
    expect(trainingProgress.exercises.length).toEqual(training.exercises.length);
    expect(trainingProgress.name).toEqual(training.name);
    expect(trainingProgress.description).toEqual(training.description);
    expect(trainingProgress.student_id).toEqual(training.student_id);
    expect(trainingProgress.personal_id).toEqual(training.personal_id);
    expect(trainingProgress.finish_feedback).toBeNull();
    expect(trainingProgress.finish_status).toBeNull();
    expect(trainingProgress.started_at).toBeDefined();
    expect(trainingProgress.finished_at).toBeNull();
    expect(trainingProgress.completed_series).toEqual([]);
  });

  it("should allow the personal to execute a training without a student", async () => {
    const training = await trainingRepository.create({
      name: "Personal workout",
      description: "Trainer execution",
      show_to_student: false,
      personal_id: "personal-123",
      exercises: [{
        id: "exercise-1",
        name: "Squat",
        personal_id: "personal-123",
        instructions: "Keep control",
        type: EXERCISE_TYPE.LEGS,
        video: "",
        rest: 60,
        series: 3
      }]
    });

    const progress = await service.startTraining(training._id.toString(), "personal-123", USER_TYPE.PERSONAL);

    expect(progress.student_id).toBeUndefined();
    expect(progress.executor_id).toBe("personal-123");
    expect(progress.executor_type).toBe(USER_TYPE.PERSONAL);

    const updated = await service.completeSeries(progress.id, "personal-123", "exercise-1", 1, 42.5);
    expect(updated.completed_series[0].load).toBe(42.5);

    await service.finishTraining(progress.id, FINISH_STATUS.INTENSA, "personal-123");
    const personalHistory = await repository.findFinishedByExecutor("personal-123", USER_TYPE.PERSONAL);
    expect(personalHistory).toHaveLength(1);
    expect(personalHistory[0].completed_series[0].load).toBe(42.5);
    expect(await repository.findFinishedByExecutor("personal-123", USER_TYPE.STUDENT)).toHaveLength(0);
  });

  it("counts finished workouts with at least one recorded set, including partial and legacy workouts", async () => {
    const completedSeries = [{
      exercise_id: 'exercise-1',
      series: 1,
      load: 0,
      completed_at: new Date('2026-11-16T09:30:00.000Z'),
    }];
    const emptyWorkoutId = new Types.ObjectId();
    const legacyEmptyWorkoutId = new Types.ObjectId();
    await model.create([
      {
        _id: new Types.ObjectId(),
        training_id: 'training-1', name: 'Monday workout', personal_id: 'personal-123',
        student_id: 'student-123', executor_id: 'student-123', executor_type: USER_TYPE.STUDENT,
        completed_series: completedSeries,
        started_at: new Date('2026-11-16T09:00:00.000Z'), finished_at: new Date('2026-11-16T10:00:00.000Z'),
      },
      {
        _id: new Types.ObjectId(),
        training_id: 'training-2', name: 'Wednesday workout', personal_id: 'personal-123',
        student_id: 'student-123',
        completed_series: completedSeries,
        started_at: new Date('2026-11-18T09:00:00.000Z'), finished_at: new Date('2026-11-18T10:00:00.000Z'),
      },
      {
        _id: new Types.ObjectId(),
        training_id: 'training-3', name: 'Other student', personal_id: 'personal-123',
        student_id: 'other-student', executor_id: 'other-student', executor_type: USER_TYPE.STUDENT,
        completed_series: completedSeries,
        started_at: new Date('2026-11-18T09:00:00.000Z'), finished_at: new Date('2026-11-18T10:00:00.000Z'),
      },
      {
        _id: new Types.ObjectId(),
        training_id: 'training-4', name: 'Previous week', personal_id: 'personal-123',
        student_id: 'student-123', executor_id: 'student-123', executor_type: USER_TYPE.STUDENT,
        completed_series: completedSeries,
        started_at: new Date('2026-11-15T09:00:00.000Z'), finished_at: new Date('2026-11-15T10:00:00.000Z'),
      },
      {
        _id: new Types.ObjectId(),
        training_id: 'training-5', name: 'Active workout', personal_id: 'personal-123',
        student_id: 'student-123', executor_id: 'student-123', executor_type: USER_TYPE.STUDENT,
        completed_series: completedSeries,
        started_at: new Date('2026-11-19T09:00:00.000Z'),
      },
      {
        _id: emptyWorkoutId,
        training_id: 'training-6', name: 'Finished without sets', personal_id: 'personal-123',
        student_id: 'student-123', executor_id: 'student-123', executor_type: USER_TYPE.STUDENT,
        completed_series: [],
        finished_at: new Date('2026-11-20T10:00:00.000Z'),
        finish_feedback: 'Equipment unavailable',
      },
      {
        _id: legacyEmptyWorkoutId,
        training_id: 'training-7', name: 'Legacy workout without sets', personal_id: 'personal-123',
        student_id: 'student-123',
        finished_at: new Date('2026-11-21T10:00:00.000Z'),
      },
    ]);
    await model.collection.updateOne({ _id: legacyEmptyWorkoutId }, { $unset: { completed_series: 1 } });

    const activity = await service.getWeeklyActivity(
      'student-123',
      USER_TYPE.STUDENT,
      '2026-11-16T00:00:00.000Z',
      '2026-11-23T00:00:00.000Z',
    );

    expect(activity.completed_at.map((date) => date.toISOString())).toEqual([
      '2026-11-16T10:00:00.000Z',
      '2026-11-18T10:00:00.000Z',
    ]);
    expect((await repository.findById(emptyWorkoutId.toString())).finish_feedback).toBe('Equipment unavailable');
  });

  it('should reject an invalid weekly activity range', async () => {
    await expect(service.getWeeklyActivity(
      'student-123',
      USER_TYPE.STUDENT,
      '2026-11-23T00:00:00.000Z',
      '2026-11-16T00:00:00.000Z',
    )).rejects.toThrow('Weekly activity range must be between 1 and 8 days');
  });

  it("should reject a personal trying to execute another personal's training", async () => {
    const training = await trainingRepository.create({
      name: "Private workout",
      description: "Owner only",
      show_to_student: false,
      personal_id: "owner-personal",
      exercises: []
    });

    await expect(service.startTraining(training._id.toString(), "another-personal", USER_TYPE.PERSONAL))
      .rejects.toThrow("Training is not available for this user");
  });

  it('refuses to start a legacy training assigned by a different personal', async () => {
    const training = await trainingRepository.create({
      name: 'Legacy assignment', show_to_student: true, personal_id: 'other-personal', student_id: 'student-123',
    });
    await expect(service.startTraining(training._id.toString(), 'student-123', USER_TYPE.STUDENT))
      .rejects.toThrow('Training is not available for this user');
    expect(await service.getCurrentTraining('student-123')).toBeNull();
  });

  it("should reject finishing or canceling another user's execution", async () => {
    const training = await trainingRepository.create({
      name: "Protected execution",
      description: "Owner only",
      show_to_student: true,
      student_id: "student-owner",
      personal_id: "personal-123",
      exercises: []
    });
    const progress = await service.startTraining(training._id.toString(), "student-owner", USER_TYPE.STUDENT);

    await expect(service.finishTraining(progress.id, FINISH_STATUS.MODERADA, "another-student"))
      .rejects.toThrow("TrainingProgress not found");
    await expect(service.cancelTraining(progress.id, "another-student"))
      .rejects.toThrow("TrainingProgress not found");
  });

  it("should persist the load used in each completed series without duplicates", async () => {
    const training = await trainingRepository.create({
      name: "Load progression",
      description: "Track each series",
      show_to_student: true,
      student_id: "student-123",
      personal_id: "personal-123",
      exercises: [{
        id: "exercise-1",
        name: "Bench press",
        personal_id: "personal-123",
        instructions: "Control the movement",
        type: EXERCISE_TYPE.CHEST,
        video: "",
        rest: 60,
        series: 3
      }]
    });
    const progress = await service.startTraining(training._id.toString(), "student-123", USER_TYPE.STUDENT);

    const firstRecord = await service.completeSeries(progress.id, "student-123", "exercise-1", 1, 82.5);
    expect(firstRecord.completed_series).toHaveLength(1);
    expect(firstRecord.completed_series[0]).toMatchObject({
      exercise_id: "exercise-1",
      series: 1,
      load: 82.5
    });
    expect(firstRecord.completed_series[0].completed_at).toBeDefined();

    const correctedRecord = await service.completeSeries(progress.id, "student-123", "exercise-1", 1, 85);
    expect(correctedRecord.completed_series).toHaveLength(1);
    expect(correctedRecord.completed_series[0].load).toBe(85);

    const secondRecord = await service.completeSeries(progress.id, "student-123", "exercise-1", 2, 87.5);
    expect(secondRecord.completed_series).toHaveLength(2);
    expect(secondRecord.completed_series[1]).toMatchObject({ series: 2, load: 87.5 });

    await Promise.all([
      service.completeSeries(progress.id, "student-123", "exercise-1", 2, 87.5),
      service.completeSeries(progress.id, "student-123", "exercise-1", 3, 90),
      service.completeSeries(progress.id, "student-123", "exercise-1", 3, 90),
    ]);

    const finished = await service.finishTraining(progress.id, FINISH_STATUS.INTENSA, "student-123");
    expect(finished.finished_at).toBeDefined();
    expect(finished.completed_series).toEqual(expect.arrayContaining([
      expect.objectContaining({ exercise_id: "exercise-1", series: 1, load: 85 }),
      expect.objectContaining({ exercise_id: "exercise-1", series: 2, load: 87.5 }),
      expect.objectContaining({ exercise_id: "exercise-1", series: 3, load: 90 })
    ]));
    expect(finished.exercises[0]).not.toHaveProperty("load");

    const persistedExecution = await repository.findById(progress.id);
    expect(persistedExecution.completed_series.map(item => item.load)).toEqual([85, 87.5, 90]);
    expect(persistedExecution.finished_at).toBeDefined();
  });

  it("should preload the executor's latest load for the same exercise", async () => {
    const training = await trainingRepository.create({
      name: "Reusable load",
      show_to_student: true,
      student_id: "student-123",
      personal_id: "personal-123",
      exercises: [{
        id: "exercise-1",
        name: "Bench press",
        personal_id: "personal-123",
        type: EXERCISE_TYPE.CHEST,
        rest: 60,
        series: 3
      }]
    });

    const firstProgress = await service.startTraining(training._id.toString(), "student-123", USER_TYPE.STUDENT);
    await service.completeSeries(firstProgress.id, "student-123", "exercise-1", 1, 42.5);
    await service.finishTraining(firstProgress.id, FINISH_STATUS.MODERADA, "student-123");

    const nextProgress = await service.startTraining(training._id.toString(), "student-123", USER_TYPE.STUDENT);

    expect(nextProgress.last_loads).toEqual({ "exercise-1": 42.5 });
    expect(nextProgress.exercises[0]).not.toHaveProperty("load");
    expect(await repository.findLastLoadsByExecutor("another-student", USER_TYPE.STUDENT, ["exercise-1"]))
      .toEqual({});
  });

  it("should complete every exercise in a combined series atomically", async () => {
    const training = await trainingRepository.create({
      name: "Combined arms",
      show_to_student: true,
      student_id: "student-123",
      personal_id: "personal-123",
      exercises: [
        { id: "exercise-1", name: "Curl", personal_id: "personal-123", type: EXERCISE_TYPE.BICEPS, rest: 45, series: 3 },
        { id: "exercise-2", name: "Hammer curl", personal_id: "personal-123", type: EXERCISE_TYPE.BICEPS, rest: 45, series: 3 },
      ],
      exercise_groups: [{ id: 'group-1', exercise_ids: ['exercise-1', 'exercise-2'], series: 3, rest: 75 }],
    });
    const progress = await service.startTraining(training._id.toString(), "student-123", USER_TYPE.STUDENT);

    const updated = await service.completeGroupSeries(progress.id, "student-123", 'group-1', 1, [
      { exercise_id: 'exercise-1', load: 12 },
      { exercise_id: 'exercise-2', load: 10 },
    ]);

    expect(updated.exercise_groups).toEqual([
      { id: 'group-1', exercise_ids: ['exercise-1', 'exercise-2'], series: 3, rest: 75 },
    ]);
    expect(updated.completed_series).toEqual(expect.arrayContaining([
      expect.objectContaining({ exercise_id: 'exercise-1', series: 1, load: 12 }),
      expect.objectContaining({ exercise_id: 'exercise-2', series: 1, load: 10 }),
    ]));

    await expect(service.completeGroupSeries(progress.id, "student-123", 'group-1', 2, [
      { exercise_id: 'exercise-1', load: 12 },
    ])).rejects.toThrow('All exercises in the group must be completed together');
  });

  it("should reject series outside the exercise range or belonging to another student", async () => {
    const training = await trainingRepository.create({
      name: "Protected progress",
      description: "Validation",
      show_to_student: true,
      student_id: "student-owner",
      personal_id: "personal-123",
      exercises: [{
        id: "exercise-1",
        name: "Squat",
        personal_id: "personal-123",
        instructions: "Keep control",
        type: EXERCISE_TYPE.LEGS,
        video: "",
        rest: 60,
        series: 3
      }]
    });
    const progress = await service.startTraining(training._id.toString(), "student-owner", USER_TYPE.STUDENT);

    await expect(service.completeSeries(progress.id, "another-student", "exercise-1", 1, 40))
      .rejects.toThrow("Active TrainingProgress not found");
    await expect(service.completeSeries(progress.id, "student-owner", "exercise-1", 4, 40))
      .rejects.toThrow("Series must be between 1 and 3");
  });

  it("should finish training", async () => {
    const trainingData = {
      name: "Test",
      description: "Test description",
      show_to_student: true,
      student_id: "123",
      personal_id: "XXX",
      exercises: [
        {
          id: "1",
          name: "Exercise 1",
          personal_id: "XXX",
          instructions: "Instructions 1",
          type: EXERCISE_TYPE.BACK,
          video: "video_url",
          rest: 60,
          series: 3
        }, {
          id: "2",
          name: "Exercise 2",
          personal_id: "XXX",
          instructions: "Instructions 2",
          type: EXERCISE_TYPE.BACK,
          video: "video_url",
          rest: 60,
          series: 4
        }]
    }
    const training = await trainingRepository.create(trainingData);
    const trainingProgress = await service.startTraining(training._id.toString(), "123", USER_TYPE.STUDENT);
    const status = FINISH_STATUS.MODERADA;
    const feedback = "Great job!";
    const finished = await service.finishTraining(trainingProgress.id, status, "123", feedback);
    expect(finished).toBeTruthy();

    const trainingFinished = await repository.findById(trainingProgress.id);
    expect(trainingFinished.finish_feedback).toEqual(feedback);
    expect(trainingFinished.finish_status).toEqual(status);
    expect(trainingFinished.finished_at).toBeDefined();
    expect(trainingFinished.name).toEqual(trainingData.name);
  });

  it("should cancel a training", async () => {
    const trainingData = {
      name: "Test",
      description: "Test description",
      show_to_student: true,
      student_id: "123",
      personal_id: "XXX",
      exercises: [
        {
          id: "1",
          name: "Exercise 1",
          personal_id: "XXX",
          instructions: "Instructions 1",
          type: EXERCISE_TYPE.BACK,
          video: "video_url",
          rest: 60,
          series: 3
        }, {
          id: "2",
          name: "Exercise 2",
          personal_id: "XXX",
          instructions: "Instructions 2",
          type: EXERCISE_TYPE.BACK,
          video: "video_url",
          rest: 60,
          series: 4
        }
      ]
    }
    const training = await trainingRepository.create(trainingData);
    const trainingProgress = await service.startTraining(training._id.toString(), "123", USER_TYPE.STUDENT);
    const canceled = await service.cancelTraining(trainingProgress.id, "123");
    expect(canceled).toBeTruthy();
    expect(await service.getCurrentTraining("123")).toBeNull();
    await expect(service.startTraining(training._id.toString(), "123", USER_TYPE.STUDENT)).resolves.toMatchObject({
      training_id: training._id.toString(),
    });
  });

  it('cancels all legacy copies of the same active workout and preserves other executions', async () => {
    const started_at = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    const workout = { training_id: 'training-1', name: 'Treino A', student_id: 'student-1', personal_id: 'personal-1', started_at };
    const [selected, duplicate, completed, otherExecutor] = await model.create([
      { ...workout, _id: new Types.ObjectId() },
      { ...workout, _id: new Types.ObjectId(), executor_id: workout.student_id },
      { ...workout, _id: new Types.ObjectId(), finished_at: new Date() },
      { ...workout, _id: new Types.ObjectId(), executor_id: workout.personal_id },
    ]);

    await expect(service.cancelTraining(selected.id, workout.student_id)).resolves.toBe(true);
    expect(await service.getCurrentTraining(workout.student_id)).toBeNull();
    expect(await model.findById(duplicate._id)).toBeNull();
    expect((await service.getCurrentTraining(workout.personal_id)).id).toBe(otherExecutor.id);
    await expect(service.cancelTraining(completed.id, workout.student_id)).rejects.toThrow('TrainingProgress not found');
    expect((await model.findById(completed._id)).finished_at).toEqual(completed.finished_at);
  });

  it('allows only one concurrent workout start per executor and releases it on finish', async () => {
    const executor = 'student-1';
    const workout = { name: 'Treino A', show_to_student: true, student_id: executor, personal_id: 'personal-1', exercises: [] };
    const firstTraining = await trainingRepository.create(workout);
    const secondTraining = await trainingRepository.create({ ...workout, name: 'Treino B' });

    const results = await Promise.allSettled([
      service.startTraining(firstTraining._id.toString(), executor, USER_TYPE.STUDENT),
      service.startTraining(secondTraining._id.toString(), executor, USER_TYPE.STUDENT),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results).toContainEqual(expect.objectContaining({
      status: 'rejected',
      reason: expect.objectContaining({ message: 'There is already a training in progress' }),
    }));

    const current = await service.getCurrentTraining(executor);
    expect(await model.countDocuments({ executor_id: executor })).toBe(1);
    await service.finishTraining(current.id, FINISH_STATUS.MODERADA, executor);
    await expect(service.startTraining(secondTraining._id.toString(), executor, USER_TYPE.STUDENT)).resolves.toMatchObject({
      training_id: secondTraining._id.toString(),
    });
  });
});
