import { Test, TestingModule } from '@nestjs/testing';
import { ExercisesService } from './exercises.service';
import { ExerciseRepository } from '@src/@infra/repository/exercise/exercise.repository';
import { MongooseModule, getModelToken } from '@nestjs/mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Model, Types } from 'mongoose';
import { Exercise, ExerciseSchema } from '@src/@infra/models/exercise/mongoose/exercise.model';
import { EXERCISE_TYPE } from './enum/exercise.type';
import { UsersService } from '@src/users/users.service';
import { ExerciseVideoStorage } from './exercise-video-storage.service';
import { ExerciseVideoResolver } from './exercise-video-resolver.service';

describe('ExercisesService', () => {
  let mongod: MongoMemoryServer;
  let module: TestingModule;
  let model: Model<Exercise>;
  let service: ExercisesService;
  let repository: ExerciseRepository;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    module = await Test.createTestingModule({
      imports: [
        MongooseModule.forRootAsync({
          useFactory: async () => ({
            uri: mongod.getUri(),
          }),
        }),
        MongooseModule.forFeature([{ name: Exercise.name, schema: ExerciseSchema }]),
      ],
      providers: [
        ExercisesService,
        ExerciseRepository,
        ExerciseVideoStorage,
        {
          provide: UsersService,
          useValue: {
            getSubscriptionLimits: jest.fn().mockResolvedValue({
              id: 'plan-1', name: 'Teste', max_students: 100,
              max_exercises: 100, max_training: 100, price_brl: 49.9,
            }),
          },
        },
      ],
    }).compile();

    service = module.get<ExercisesService>(ExercisesService);
    repository = module.get<ExerciseRepository>(ExerciseRepository);
    model = module.get<Model<Exercise>>(getModelToken('Exercise'));
  });

  beforeEach(async () => {
    await model.deleteMany({});
  });

  afterEach(() => { jest.restoreAllMocks(); });

  afterAll(async () => {
    await module?.close();
    await mongod?.stop();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
  it("should create new exercise", async() => {
    const exercise = await service.create({ 
      name: "any_name",
      personal_id: "any_personal_id",
      instructions: "any_instructions",
      type: EXERCISE_TYPE.BICEPS,
      video: "any_video",
      rest: 60,
      series: 3
    });

    expect(exercise.id).toBeDefined();
    expect(exercise.name).toBe("any_name");
    expect(exercise.personal_id).toBe("any_personal_id");
    expect(exercise.instructions).toBe("any_instructions");
    expect(exercise.video).toBe("any_video");
    expect(exercise.rest).toBe(60);
    expect(exercise).not.toHaveProperty("load");
    expect(exercise.series).toBe(3);
  });

  it("shoud edit an exercise", async () => {
    const exercise = await service.create({
      name: "any_name",
      personal_id: "any_personal_id",
      instructions: "any_instructions",
      type: EXERCISE_TYPE.BICEPS,
      video: "any_video",
      rest: 60,
      series: 3
    });
    const updatedExercise = await service.update(exercise.id, {
      name: "any_name_updated",
      personal_id: "any_personal_id",
      instructions: "any_instructions",
      type: EXERCISE_TYPE.BICEPS,
      video: "any_video",
      rest: 60,
      series: 3
    });

    expect(updatedExercise.name).toBe("any_name_updated");
  })

  it("should get all by personal", async () => {
    await service.create({
      name: "any_name",
      personal_id: "personal_id_123456",
      instructions: "any_instructions",
      type: EXERCISE_TYPE.BICEPS,
      video: "any_video",
      rest: 60,
      series: 3
    });

    await service.create({
      name: "any_name_2",
      personal_id: "personal_id_123456",
      instructions: "any_instructions_2",
      type: EXERCISE_TYPE.BICEPS,
      video: "any_video_2",
      rest: 60,
      series: 3
    });

    const exercises = await service.getAllByPersonal("personal_id_123456");

    expect(exercises.data.length).toBe(2);
    expect(exercises.data[0].name).toBe("any_name");
    expect(exercises.data[0].personal_id).toBe("personal_id_123456");
  })

  it("should delete all exercises in list", async () => {
    const exercise1 = await service.create({
      name: "supino",
      personal_id: "XXXXXXXXXXXXXXXXXX",
      instructions: "fazer 3x15",
      type: EXERCISE_TYPE.CHEST,
      video: "any_video",
      rest: 60,
      series: 3
    });

    const exercise2 = await service.create({
      name: "crossover",
      personal_id: "XXXXXXXXXXXXXXXXXX",
      instructions: "4x10 progressão de carga",
      type: EXERCISE_TYPE.CHEST,
      video: "any_video_2",
      rest: 120,
      series: 3
    });

    await service.delete(exercise1.id, exercise1.personal_id)
    await service.delete(exercise2.id, exercise2.personal_id)
    const exercises = await service.getAllByPersonal("XXXXXXXXXXXXXXXXXX");
    expect(exercises.data.length).toBe(0);
  })

  it("should allow creating an exercise without instructions", async () => {
    const exercise = await service.create({
      name: "exercise without instructions",
      personal_id: "any_personal_id",
      type: EXERCISE_TYPE.CHEST,
      rest: 60,
      series: 3
    });

    expect(exercise.instructions).toBeUndefined();
  });

  it('manages catalog entries independently of personal exercises and plan limits', async () => {
    const catalog = await service.createDefault({ name: 'Agachamento', type: 'LEGS' });
    const personalInput = { name: 'Agachamento livre', type: EXERCISE_TYPE.LEGS, personal_id: 'owner', series: 3, rest: 60 };
    const personal = await service.create(personalInput);
    expect(await service.getDefaultExercises()).toEqual([catalog]);
    expect(await repository.countByPersonal('owner')).toBe(1);
    expect(await model.findById(new Types.ObjectId(catalog.id)).lean()).not.toHaveProperty('series');

    await expect(service.delete(catalog.id, 'owner')).rejects.toHaveProperty('status', 404);
    await expect(service.update(catalog.id, { ...personalInput, name: 'Novo nome' })).rejects.toHaveProperty('status', 404);
    await expect(service.deleteDefault(personal.id)).rejects.toHaveProperty('status', 404);
    await expect(service.updateDefault(personal.id, { name: 'Novo nome', type: 'LEGS' })).rejects.toHaveProperty('status', 404);
    await expect(service.updateDefaultStatus(personal.id, false)).rejects.toHaveProperty('status', 404);

    const catalogId = new Types.ObjectId(catalog.id);
    await model.updateOne({ _id: catalogId }, { $set: { instructions: 'Mantenha os pés apoiados.' } });
    expect((await service.getActiveDefaultExercises())[0]).not.toHaveProperty('instructions');
    const updated = await service.updateDefault(catalog.id, { name: 'Agachamento com halteres', type: 'LEGS' });
    expect(updated).toMatchObject({ id: catalog.id, name: 'Agachamento com halteres' });
    expect(await model.findById(catalogId).lean()).not.toHaveProperty('instructions');
    await service.deleteDefault(catalog.id);
    expect(await service.getDefaultExercises()).toEqual([]);
  });

  it('lists only active catalog entries for selection and updates availability independently', async () => {
    const active = await service.createDefault({ name: 'Agachamento', type: 'LEGS' });
    const inactive = await service.createDefault({ name: 'Supino', type: 'CHEST', active: false });

    expect(await service.getDefaultExercises()).toEqual([active, inactive]);
    expect(await service.getActiveDefaultExercises()).toEqual([expect.objectContaining({ id: active.id })]);

    const updated = await service.updateDefault(inactive.id, { name: 'Supino reto', type: 'CHEST' });
    expect(updated.active).toBe(false);
    expect(await service.updateDefaultStatus(inactive.id, true)).toEqual({ ...updated, active: true });
    expect(await service.getActiveDefaultExercises()).toEqual([
      expect.objectContaining({ id: active.id }),
      expect.objectContaining({ id: inactive.id }),
    ]);

    await service.updateDefault(active.id, { name: active.name, type: 'LEGS', active: false });
    expect(await service.getActiveDefaultExercises()).toEqual([expect.objectContaining({ id: inactive.id })]);
  });

  it('preserves the current video on metadata edits and removes it on request', async () => {
    const catalog = await service.createDefault({ name: 'Agachamento', type: 'LEGS' });
    const id = new Types.ObjectId(catalog.id);
    const video = 'https://example.com/exercise-videos/agachamento.mp4';
    await model.updateOne({ _id: id }, { $set: { video } });

    const fields = { name: 'Agachamento livre', type: 'LEGS' as const };
    await expect(service.updateDefault(catalog.id, fields)).resolves.toMatchObject({ video });
    await expect(service.updateDefault(catalog.id, { ...fields, remove_video: true })).resolves.toMatchObject({ video: undefined });
    expect(await model.findById(id).lean()).not.toHaveProperty('video');
  });

  it('keeps a failed S3 deletion pending and resolves the current video in saved workouts', async () => {
    const origin = 'https://videos.example.com';
    const oldKey = 'exercise-videos/a02ef833-3e3c-41b5-bc5c-fd10c8221e56.mp4';
    const newKey = 'exercise-videos/053db47a-75b4-4e97-8d44-7d6cfb0df918.mp4';
    const oldVideo = `${origin}/${oldKey}`;
    const newVideo = `${origin}/${newKey}`;
    jest.replaceProperty(process, 'env', { ...process.env, CLOUDFRONT_BASE_URL: origin });
    const storage = module.get(ExerciseVideoStorage);
    const signed = `${newVideo}?Signature=test`;
    expect(storage.viewerUrl(oldVideo)).toBeUndefined();
    jest.spyOn(storage, 'viewerUrl').mockImplementation(video => video ? `${video}?Signature=test` : undefined);
    jest.spyOn(storage, 'upload').mockResolvedValue({ key: newKey, url: newVideo });
    const deleteVideo = jest.spyOn(storage, 'delete').mockRejectedValueOnce(new Error('S3 unavailable')).mockResolvedValue(undefined);
    const fields = { name: 'Supino', type: EXERCISE_TYPE.CHEST, personal_id: 'owner', rest: 60, series: 3 };
    const exercise = await service.create({ ...fields, video: oldVideo });
    const exerciseId = new Types.ObjectId(exercise.id);
    const savedWorkout = { personal_id: 'owner', exercises: [exercise] };

    await expect(service.update(exercise.id, fields, {} as Express.Multer.File)).resolves.toMatchObject({ video: signed });
    expect(await model.findById(exerciseId).lean()).toMatchObject({ video: newVideo, pending_video_deletions: [oldVideo] });
    const resolver = new ExerciseVideoResolver(repository, storage);
    await expect(resolver.resolve(savedWorkout)).resolves.toMatchObject({ exercises: [{ video: signed, series: 3 }] });
    await expect(resolver.resolve({ ...savedWorkout, personal_id: 'other', exercises: [{ ...exercise }] }))
      .resolves.toMatchObject({ exercises: [{ video: undefined, series: 3 }] });

    await service['retryVideoDeletions']();
    expect(deleteVideo.mock.calls).toEqual([[oldKey], [oldKey]]);
    expect(await model.findById(exerciseId).lean()).toMatchObject({ video: newVideo, pending_video_deletions: [] });

    await service.update(exercise.id, { ...fields, remove_video: true });
    expect(deleteVideo).toHaveBeenLastCalledWith(newKey);
    await expect(resolver.resolve(savedWorkout)).resolves.toMatchObject({ exercises: [{ video: undefined, series: 3 }] });
  });

  it('deletes only the last reference to a video, including when deleting a standard exercise', async () => {
    const origin = 'https://videos.example.com';
    const key = 'exercise-videos/a02ef833-3e3c-41b5-bc5c-fd10c8221e56.mp4';
    const video = `${origin}/${key}`;
    jest.replaceProperty(process, 'env', { ...process.env, CLOUDFRONT_BASE_URL: origin });
    const deleteVideo = jest.spyOn(module.get(ExerciseVideoStorage), 'delete').mockResolvedValue(undefined);
    const fields = { name: 'Supino', type: EXERCISE_TYPE.CHEST, personal_id: 'owner', rest: 60, series: 3 };
    const personal = await service.create({ ...fields, video });
    const standard = await service.createDefault({ name: 'Supino', type: 'CHEST' });
    const standardId = new Types.ObjectId(standard.id);
    await model.updateOne({ _id: standardId }, { $set: { video } });

    await expect(service.update(personal.id, { ...fields, personal_id: 'other', remove_video: true })).rejects.toHaveProperty('status', 404);
    await service.update(personal.id, { ...fields, remove_video: true });
    expect(deleteVideo).not.toHaveBeenCalled();

    await service.deleteDefault(standard.id);
    expect(deleteVideo.mock.calls).toEqual([[key]]);
    expect(await model.findById(standardId)).toBeNull();
  });

  it('includes and updates legacy catalog entries without retaining prescription values', async () => {
    const id = new Types.ObjectId();
    await model.collection.insertOne({ _id: id, name: 'Remada', type: 'BACK', personal_id: '', rest: 60, series: 4 });

    expect(await service.getDefaultExercises()).toEqual([expect.objectContaining({ id: id.toString(), name: 'Remada', active: true })]);
    expect(await service.getActiveDefaultExercises()).toEqual([expect.objectContaining({ id: id.toString() })]);
    await service.updateDefaultStatus(id.toString(), false);
    expect(await service.getActiveDefaultExercises()).toEqual([]);
    expect(await model.findById(id).lean()).toMatchObject({ personal_id: '', rest: 60, series: 4, active: false });
    const updated = await service.updateDefault(id.toString(), { name: 'Remada sentada', type: 'BACK' });
    expect(updated).not.toHaveProperty('rest');
    expect(await model.findById(id).lean()).not.toHaveProperty('series');
  });
});
