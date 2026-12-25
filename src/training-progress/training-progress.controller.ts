import { Body, Controller, Get, Header, HttpCode, HttpStatus, Param, Post, Query, Req, UseGuards, UsePipes, ValidationPipe } from '@nestjs/common';
import { Roles } from '@src/guards/roles.decorator';
import { RolesGuard } from '@src/guards/roles.guard';
import { TrainingProgressService } from '@src/training-progress/training-progress.service';
import { USER_TYPE } from '@src/users/enum/user.type';
import { StartTrainingDto } from './dtos/start-training.dto';
import { FinishTrainingDto } from './dtos/finish-training.dto';
import { AuthGuard } from '@src/guards/auth.guard';
import { TrainingsService } from '@src/trainings/trainings.service';
import { CompleteSeriesDto } from './dtos/complete-series.dto';
import { Request } from 'express';
import { WeeklyActivityDto } from './dtos/weekly-activity.dto';
import { CompleteGroupSeriesDto } from './dtos/complete-group-series.dto';

@Controller('training-progress')
@Roles(USER_TYPE.STUDENT, USER_TYPE.PERSONAL)
@UseGuards(AuthGuard, RolesGuard)
@UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }))
export class TrainingProgressController {
  constructor(
    private readonly trainingProgressService: TrainingProgressService,
    private trainingService: TrainingsService
  ) {}

  @Get('/')
  @Header('Cache-Control', 'private, no-store')
  async getTrainings(@Req() request: Request) {
    const user = request['user'];
    return user.type === USER_TYPE.PERSONAL
      ? await this.trainingService.getAllByPersonal(user.id)
      : await this.trainingService.getAllByStudent(user.id)
  }

  @Get('/current')
  @Header('Cache-Control', 'no-store')
  async getCurrentTraining(@Req() request: Request) {
    const user = request['user'];
    const progress = await this.trainingProgressService.getCurrentTraining(user.id);
    if (!progress || user.type !== USER_TYPE.STUDENT) return progress;
    return { ...progress, show_workout_timer: user.show_workout_timer };
  }

  @Get('/weekly-activity')
  async getWeeklyActivity(@Req() request: Request, @Query() query: WeeklyActivityDto) {
    const user = request['user'];
    return await this.trainingProgressService.getWeeklyActivity(user.id, user.type, query.start, query.end);
  }

  @Get('/:id')
  @Header('Cache-Control', 'private, no-store')
  async showTraining(@Req() request: Request, @Param('id') trainingId: string) {
    const user = request['user'];
    return await this.trainingService.getByIdForExecutor(trainingId, user.id, user.type)
  }

  @Post('/start')
  @Header('Cache-Control', 'private, no-store')
  @HttpCode(HttpStatus.OK)
  async startTraining(@Req() request: Request, @Body() body: StartTrainingDto) {
    const user = request['user'];
    return await this.trainingProgressService.startTraining(body.id, user.id, user.type);
  }

  @Post('/finish')
  @Header('Cache-Control', 'private, no-store')
  @HttpCode(HttpStatus.OK)
  async finishTraining(@Req() request: Request, @Body() Body: FinishTrainingDto) {
    const { id, status, feedback } = Body
    return await this.trainingProgressService.finishTraining(id, status, request['user'].id, feedback)
  }

  @Post('/series')
  @Header('Cache-Control', 'private, no-store')
  @HttpCode(HttpStatus.OK)
  async completeSeries(@Req() request: Request, @Body() body: CompleteSeriesDto) {
    const { id, exercise_id, series, load } = body;
    return await this.trainingProgressService.completeSeries(id, request['user'].id, exercise_id, series, load);
  }

  @Post('/series-group')
  @Header('Cache-Control', 'private, no-store')
  @HttpCode(HttpStatus.OK)
  async completeGroupSeries(@Req() request: Request, @Body() body: CompleteGroupSeriesDto) {
    return await this.trainingProgressService.completeGroupSeries(
      body.id,
      request['user'].id,
      body.group_id,
      body.series,
      body.exercises,
    );
  }

  @Post(['/cancel', '/calcel'])
  @HttpCode(HttpStatus.OK)
  async cancelTraining(@Req() request: Request, @Body() body: StartTrainingDto) {
    return await this.trainingProgressService.cancelTraining(body.id, request['user'].id)
  }
}
