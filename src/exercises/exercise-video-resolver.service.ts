import { Injectable } from '@nestjs/common';
import { ExerciseRepository } from '@src/@infra/repository/exercise/exercise.repository';
import { DEFAULT_EXERCISE_OWNER } from '@src/@infra/models/exercise/mongoose/exercise.model';
import mongoose from 'mongoose';
import { Exercise } from './exercise.entity';
import { ExerciseVideoStorage } from './exercise-video-storage.service';

interface Workout {
  personal_id: string;
  exercises?: Exercise[];
}

@Injectable()
export class ExerciseVideoResolver {
  constructor(private readonly repository: ExerciseRepository, private readonly storage: ExerciseVideoStorage) {}

  async resolve<T extends Workout>(workout: T): Promise<T> {
    await this.resolveAll([workout]);
    return workout;
  }

  async resolveAll<T extends Workout>(workouts: T[]): Promise<T[]> {
    const ids = [...new Set(workouts.flatMap(workout => (workout.exercises ?? []).map(exercise => exercise.id)))]
      .filter(id => mongoose.isObjectIdOrHexString(id));
    const sources = ids.length
      ? await this.repository.findVideoSources(ids, [...new Set(workouts.map(workout => workout.personal_id))])
      : [];
    const byId = new Map(sources.map(source => [source._id.toString(), source]));
    for (const workout of workouts) {
      for (const exercise of workout.exercises ?? []) {
        const source = byId.get(exercise.id?.toLowerCase());
        const canUseSource = source && [workout.personal_id, DEFAULT_EXERCISE_OWNER, ''].includes(source.personal_id);
        const currentVideo = canUseSource ? source.video : undefined;
        if (this.storage.isManagedVideo(exercise.video) || this.storage.isManagedVideo(currentVideo)) {
          exercise.video = this.storage.viewerUrl(currentVideo);
        }
      }
    }
    return workouts;
  }

  hideManagedVideos<T extends Workout>(workout: T): T {
    for (const exercise of workout.exercises ?? []) {
      if (this.storage.isManagedVideo(exercise.video)) exercise.video = undefined;
    }
    return workout;
  }
}
