import { Test, TestingModule } from '@nestjs/testing';
import { TrainingsService } from './trainings.service';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Model } from 'mongoose';
import { Training, TrainingSchema } from '@src/@infra/models/training/mongoose/training.model';
import { MongooseModule, getModelToken } from '@nestjs/mongoose';
import TrainingsRepository from '@src/@infra/repository/trainings/training.repository';
import CreateTrainingInput from './dtos/create-training.dto';
import { EXERCISE_TYPE } from '@src/exercises/enum/exercise.type';
import { UsersService } from '@src/users/users.service';
import { USER_TYPE } from '@src/users/enum/user.type';
import { ExerciseVideoResolver } from '@src/exercises/exercise-video-resolver.service';

let mongod: MongoMemoryServer;

describe('TrainingsService', () => {
  let service: TrainingsService;
  let repository: TrainingsRepository;
  let model: Model<Training>;
  let usersService: UsersService;
  let module: TestingModule;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
  });

  afterEach(async () => module?.close());
  afterAll(async () => mongod?.stop());

  beforeEach(async () => {
    module = await Test.createTestingModule({
      imports: [
        MongooseModule.forRootAsync({
          useFactory: async () => ({
            uri: mongod.getUri(),
          }),
        }),
        MongooseModule.forFeature([{ name: Training.name, schema: TrainingSchema }]),
      ],
      providers: [
        TrainingsService,
        TrainingsRepository,
        { provide: ExerciseVideoResolver, useValue: { resolve: async (item) => item, resolveAll: async (items) => items, hideManagedVideos: (item) => item } },
        {
          provide: UsersService,
          useValue: {
            findById: jest.fn(async (id: string) => {
              const personal_id = {
                '123': 'XXX', 'other-student': 'XXX',
                STUDENT_XXX: 'XXX', STUDENT_YYY: 'XXX',
                destination: 'XXX', outsider: 'other-personal',
              }[id];
              return personal_id ? { id, type: USER_TYPE.STUDENT, personal_id } : null;
            }),
            getSubscriptionLimits: jest.fn().mockResolvedValue({
              id: 'plan-1', name: 'Teste', max_students: 100,
              max_exercises: 100, max_training: 100, price_brl: 49.9,
            }),
          },
        },
      ],
    }).compile();

    service = module.get<TrainingsService>(TrainingsService);
    repository = module.get<TrainingsRepository>(TrainingsRepository);
    model = module.get<Model<Training>>(getModelToken('Training'));
    usersService = module.get(UsersService);
    await model.deleteMany({});
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it("should create a training", async () => {
    const training = await service.create(getTrainingData());

    expect(training).toBeDefined();
    expect(training.id).toBeDefined();
    expect(training.name).toBe("Test");
    expect(training.description).toBe("Test description");
    expect(training.show_to_student).toBe(true);
    expect(training.student_id).toBe("123");
    expect(training.personal_id).toBe("XXX");
    expect(training.exercises).toHaveLength(2);
  });

  it("should create a personal training without a student and keep it private", async () => {
    const data = getTrainingData();
    delete data.student_id;
    data.show_to_student = true;

    const training = await service.create(data);

    expect(training.student_id).toBeUndefined();
    expect(training.show_to_student).toBe(false);
  });

  it("should preserve a valid exercise group", async () => {
    const data = getTrainingData();
    data.exercise_groups = [{ id: 'group-1', exercise_ids: ['1', '2'], series: 3, rest: 75 }];

    const training = await service.create(data);

    expect(training.exercise_groups).toEqual([
      { id: 'group-1', exercise_ids: ['1', '2'], series: 3, rest: 75 },
    ]);
  });

  it('copies an independent workout with its exercise order and combinations and no student', async () => {
    const input = getTrainingData();
    input.exercises[0] = { ...input.exercises[0], personal_id: '', load_progression: true };
    input.exercise_groups = [{ id: 'group-1', exercise_ids: ['1', '2'], series: 3, rest: 75 }];
    const original = await service.create(input);

    const copy = await service.copy(original.id, original.personal_id, { show_to_student: true });

    expect(original.exercises[0]).toMatchObject({ instructions: input.exercises[0].instructions, load_progression: true });
    expect(copy).toEqual({
      ...original,
      id: expect.any(String),
      name: 'Test (cópia)',
      student_id: undefined,
      show_to_student: false,
    });
    expect(copy.id).not.toBe(original.id);
    await expect(service.getById(original.id)).resolves.toEqual(original);

    await service.update({
      ...input,
      id: original.id,
      exercises: [{ ...input.exercises[0], instructions: undefined, load_progression: false }, input.exercises[1]],
    });
    const updated = await service.getById(original.id);
    expect(updated.exercises[0]).toMatchObject({ instructions: undefined, load_progression: false });
  });

  it('lists drafts and published workouts in the student record only for their personal', async () => {
    const input = getTrainingData();
    const published = await service.create(input);
    const draft = await service.create({ ...input, show_to_student: false });
    await service.create({ ...input, student_id: 'other-student' });
    const legacy = await repository.create({ ...input, personal_id: 'other-personal' });

    const managed = await service.getAllByStudentForPersonal(input.student_id, input.personal_id);
    expect(managed.map(({ id }) => id).sort()).toEqual([published.id, draft.id].sort());
    await expect(service.getAllByStudent(input.student_id)).resolves.toEqual([published]);
    await expect(service.getAllByStudentForPersonal(input.student_id, 'other-personal')).resolves.toEqual([]);
    await expect(service.getByIdForExecutor(legacy._id.toString(), input.student_id, USER_TYPE.STUDENT)).rejects.toThrow('Training is not available');
  });

  it.each([false, true])('copies to another student with publication set to %s', async (published) => {
    const original = await service.create(getTrainingData());
    const options = { student_id: 'destination', ...(published ? { show_to_student: true } : {}) };
    const copy = await service.copy(original.id, original.personal_id, options);

    expect(copy).toMatchObject({ student_id: 'destination', show_to_student: published });
    await expect(service.getAllByStudent('destination')).resolves.toEqual(published ? [copy] : []);
  });

  it('rejects foreign assignments on create and update and permits clearing an assignment', async () => {
    const input = getTrainingData();
    const original = await service.create(input);
    await expect(service.create({ ...input, student_id: 'outsider' })).rejects.toThrow('Selecione um aluno da sua lista.');
    await expect(service.update({ ...input, id: original.id, student_id: 'outsider' })).rejects.toThrow('Selecione um aluno da sua lista.');
    await expect(service.getById(original.id)).resolves.toEqual(original);

    const unassigned = await service.update({ ...input, id: original.id, student_id: ' ' });
    expect(unassigned.student_id).toBeUndefined();
    expect(unassigned.show_to_student).toBe(false);
    expect(await service.getAllByStudent(input.student_id)).toEqual([]);
  });

  it('rejects copying a workout or assigning its copy outside the trainer account', async () => {
    const original = await service.create(getTrainingData());
    await expect(service.copy(original.id, 'OTHER')).rejects.toThrow('Este treino pertence a outro personal.');

    jest.mocked(usersService.findById).mockResolvedValueOnce({
      id: 'destination', type: USER_TYPE.STUDENT, personal_id: 'OTHER',
      name: 'Aluno', email: 'student@example.com', blocked: false, phone: '',
    });
    await expect(service.copy(original.id, original.personal_id, { student_id: 'destination' }))
      .rejects.toThrow('Selecione um aluno da sua lista.');
    await expect(repository.countByPersonal(original.personal_id)).resolves.toBe(1);
  });

  it('counts copies toward the trainer’s plan limit', async () => {
    const original = await service.create(getTrainingData());
    jest.mocked(usersService.getSubscriptionLimits).mockResolvedValueOnce({
      id: 'plan-1', name: 'Teste', max_students: 100,
      max_exercises: 100, max_training: 1, price_brl: 49.9,
      unlimited_students: false, unlimited_exercises: false, unlimited_training: false,
    });

    await expect(service.copy(original.id, original.personal_id)).rejects.toThrow('Limite de 1 treino');
    await expect(repository.countByPersonal(original.personal_id)).resolves.toBe(1);
  });

  it("should reject groups that repeat or reference missing exercises", async () => {
    const data = getTrainingData();
    data.exercise_groups = [{ id: 'group-1', exercise_ids: ['1', 'missing'], series: 3, rest: 75 }];

    await expect(service.create(data)).rejects.toThrow('Exercise groups must contain unique exercises');
  });

  it("should update a training", async () => {
    const training = await service.create(getTrainingData());
    const updated = await service.update({
      id: training.id,
      name: "Test updated",
      description: "Test description updated",
      show_to_student: false,
      student_id: "123",
      personal_id: "XXX",
      exercises: []
    });

    expect(updated).toBeDefined();
    expect(updated.id).toBe(training.id);
    expect(updated.name).toBe("Test updated");
    expect(updated.description).toBe("Test description updated");
  });

  it("should delete a training", async () => {
    const training = await service.create(getTrainingData());
    const deleted = await service.delete(training.id);

    expect(deleted).toBe(true);
  })

  it("should get all by personal", async () => {
    const data = getTrainingData();
    delete data.student_id;
    data.personal_id = "123ABC";
    await service.create(data);
    data.personal_id = "456ABC"
    await service.create(data);
    await service.create(data);

    const trainings01 = await service.getAllByPersonal("123ABC");
    expect(trainings01).toHaveLength(1);

    const trainings02 = await service.getAllByPersonal("456ABC");
    expect(trainings02).toHaveLength(2);
  })

  it("should get all by student", async () => {
    const data = getTrainingData();
    data.student_id = "STUDENT_XXX";
    await service.create(data);
    data.student_id = "STUDENT_YYY"
    await service.create(data);
    await service.create(data);

    const trainings01 = await service.getAllByStudent("STUDENT_XXX");
    expect(trainings01).toHaveLength(1);

    const trainings02 = await service.getAllByStudent("STUDENT_YYY");
    expect(trainings02).toHaveLength(2);
  })
});


const getTrainingData = (): CreateTrainingInput => {
  const exercise_1 = {
    id: "1",
    name: "Exercise 1",
    personal_id: "XXX",
    instructions: "Instructions 1",
    type: EXERCISE_TYPE.BACK,
    video: "video_url",
    rest: 60,
    series: 3
  };
  const exercise_2 = {
    id: "2",
    name: "Exercise 2",
    personal_id: "XXX",
    instructions: "Instructions 2",
    type: EXERCISE_TYPE.BACK,
    video: "video_url",
    rest: 60,
    series: 4
  };

  return {
    name: "Test",
    description: "Test description",
    show_to_student: true,
    student_id: "123",
    personal_id: "XXX",
    exercises: [exercise_1, exercise_2]
  } as CreateTrainingInput
}
