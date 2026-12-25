import { NotFoundException } from '@nestjs/common';
import { USER_TYPE } from '@src/users/enum/user.type';
import { ReportsService } from './reports.service';

describe('ReportsService', () => {
  const repository = { findFinishedByExecutor: jest.fn(), deleteFinishedByExecutor: jest.fn() };
  const usersService = { findById: jest.fn() };
  let service: ReportsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new ReportsService(repository as any, usersService as any);
  });

  it('builds load evolution from finished workout executions', async () => {
    usersService.findById.mockResolvedValue({ id: 'student-1', name: 'Ana', type: USER_TYPE.STUDENT, personal_id: 'personal-1' });
    repository.findFinishedByExecutor.mockResolvedValue([
      execution('progress-1', new Date('2026-10-01T10:00:00Z'), [20, 22.5]),
      execution('progress-2', new Date('2026-10-08T10:00:00Z'), [22.5, 25, 25]),
    ]);

    const report = await service.getEvolution('student-1', USER_TYPE.STUDENT, undefined, 'exercise-1');

    expect(report.subject).toEqual({ id: 'student-1', name: 'Ana', type: USER_TYPE.STUDENT });
    expect(repository.findFinishedByExecutor).toHaveBeenCalledWith('student-1', USER_TYPE.STUDENT, 501);
    expect(report.exercises).toEqual([{ id: 'exercise-1', name: 'Supino', executions: 2, personal_best: 25 }]);
    expect(report.points.map((point) => point.max_load)).toEqual([22.5, 25]);
    expect(report.summary).toMatchObject({
      initial_load: 22.5,
      current_load: 25,
      absolute_change: 2.5,
      percentage_change: 11.1,
      personal_best: 25,
      total_executions: 2,
      total_series: 5,
    });
  });

  it('builds the personal own evolution when no student is selected', async () => {
    usersService.findById.mockResolvedValue({ id: 'personal-1', name: 'Carlos', type: USER_TYPE.PERSONAL });
    repository.findFinishedByExecutor.mockResolvedValue([
      execution('progress-1', new Date('2026-10-01T10:00:00Z'), [30, 32.5]),
    ]);

    const report = await service.getEvolution('personal-1', USER_TYPE.PERSONAL);

    expect(report.subject).toEqual({ id: 'personal-1', name: 'Carlos', type: USER_TYPE.PERSONAL });
    expect(repository.findFinishedByExecutor).toHaveBeenCalledWith('personal-1', USER_TYPE.PERSONAL, 501);
    expect(report.summary.current_load).toBe(32.5);
  });

  it('prevents a personal from viewing another personal student', async () => {
    usersService.findById.mockResolvedValue({ id: 'student-2', name: 'Bia', type: USER_TYPE.STUDENT, personal_id: 'personal-2' });
    await expect(service.getEvolution('personal-1', USER_TYPE.PERSONAL, 'student-2')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('returns all finished sessions and combines the workout and exercise filters', async () => {
    usersService.findById.mockResolvedValue({ id: 'student-1', name: 'Ana', type: USER_TYPE.STUDENT });
    repository.findFinishedByExecutor.mockResolvedValue([
      execution('with-load', new Date('2026-10-01T10:00:00Z'), [20]),
      execution('without-load', new Date('2026-10-02T10:00:00Z'), []),
      { ...execution('other-training', new Date('2026-10-03T10:00:00Z'), [25]), training_id: 'training-2', name: 'Treino B' },
    ]);

    const unfiltered = await service.getEvolution('student-1', USER_TYPE.STUDENT, 'ignored-student');
    expect(unfiltered.history.map((item) => item.progress_id)).toEqual(['other-training', 'without-load', 'with-load']);
    expect(unfiltered.history[1]).toMatchObject({ completed_series: 0, exercises: [] });
    expect(usersService.findById).toHaveBeenCalledWith('student-1');

    const filtered = await service.getEvolution('student-1', USER_TYPE.STUDENT, undefined, 'exercise-1', 'training-1');
    expect(filtered.trainings.map((item) => item.id)).toEqual(['training-1', 'training-2']);
    expect(filtered.history.map((item) => item.progress_id)).toEqual(['with-load']);
    expect(filtered.points.map((point) => point.max_load)).toEqual([20]);
  });

  it('only attempts to remove a finished execution within the selected personal or owned student', async () => {
    repository.deleteFinishedByExecutor.mockResolvedValue(true);
    usersService.findById.mockResolvedValue({ id: 'student-1', type: USER_TYPE.STUDENT, personal_id: 'another-personal' });
    await expect(service.removeExecution('personal-1', 'progress-1', 'student-1')).rejects.toBeInstanceOf(NotFoundException);
    expect(repository.deleteFinishedByExecutor).not.toHaveBeenCalled();

    usersService.findById.mockResolvedValue({ id: 'student-1', type: USER_TYPE.STUDENT, personal_id: 'personal-1' });
    await service.removeExecution('personal-1', 'progress-1', 'student-1');
    expect(repository.deleteFinishedByExecutor).toHaveBeenCalledWith('progress-1', 'student-1', USER_TYPE.STUDENT);

    repository.deleteFinishedByExecutor.mockResolvedValue(false);
    usersService.findById.mockResolvedValue({ id: 'personal-1', type: USER_TYPE.PERSONAL });
    await expect(service.removeExecution('personal-1', 'progress-2')).rejects.toBeInstanceOf(NotFoundException);
    expect(repository.deleteFinishedByExecutor).toHaveBeenCalledWith('progress-2', 'personal-1', USER_TYPE.PERSONAL);
  });

  function execution(id: string, finishedAt: Date, loads: number[]) {
    return {
      _id: { toString: () => id },
      training_id: 'training-1',
      name: 'Treino A',
      finished_at: finishedAt,
      exercises: [{ id: 'exercise-1', name: 'Supino', series: 3 }],
      completed_series: loads.map((load, index) => ({ exercise_id: 'exercise-1', series: index + 1, load })),
    };
  }
});
