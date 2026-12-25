import { Body, Controller, Delete, Get, Header, Headers, HttpCode, HttpStatus, Param, Post, Put, Query, UploadedFile, UseGuards, UseInterceptors, UsePipes, ValidationPipe } from '@nestjs/common';
import { ExercisesService } from '@src/exercises/exercises.service';
import { AuthGuard } from '@src/guards/auth.guard';
import { Roles } from '@src/guards/roles.decorator';
import { RolesGuard } from '@src/guards/roles.guard';
import { USER_TYPE } from '@src/users/enum/user.type';
import Paginate from '@src/@shared/pagination/paginate';
import SearchQueryDto from '@src/@shared/pagination/search-query.dto';
import HttpLinks from '@src/@shared/http-controls/http-links';
import { CreateExerciseInput, UpdateExerciseInput } from './inputs/create-exercise.input';
import { ExerciseVideoUploadInterceptor } from './exercise-video-upload.interceptor';

@Roles(USER_TYPE.PERSONAL)
@UseGuards(AuthGuard, RolesGuard)
@UsePipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }))
@Controller('exercises')
export class ExercisesController {
  constructor(protected readonly service: ExercisesService) { }

  @Get('/')
  async listAll(@Headers() headers: any, @Query() query: SearchQueryDto) {
    const { user_id } = headers
    const { search = '', exercise_type = '' , page = 1, limit = 10 } = query
    const result = await this.service.getAllByPersonal(user_id, search, exercise_type, page, limit)
    return Paginate.create('exercises', result.data, result.total, page, limit)
  }

  @Get('/defaults')
  @Header('Cache-Control', 'private, no-store')
  async getDefaultExercises() {
    return await this.service.getActiveDefaultExercises();
  }

  @Post('/')
  @Header('Cache-Control', 'private, no-store')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(ExerciseVideoUploadInterceptor)
  async createExercise(@Headers() headers: any, @Body() body: CreateExerciseInput, @UploadedFile() video?: Express.Multer.File) {
    const { user_id } = headers
    const exerciseData = {
      ...body,
      personal_id: user_id
    }
    const data = await this.service.create(exerciseData, video)
    return {
      data,
      _links: HttpLinks.create('exercises', data.id)
    }
  }

  @Put('/:id')
  @Header('Cache-Control', 'private, no-store')
  @UseInterceptors(ExerciseVideoUploadInterceptor)
  async updateExercise(@Param('id') id: string, @Headers() headers: any, @Body() body: UpdateExerciseInput, @UploadedFile() video?: Express.Multer.File) {
    const { user_id } = headers
    const exerciseData = { ...body, personal_id: user_id }
    return await this.service.update(id, exerciseData, video)
  }

  @Delete('/:id')
  async deleteExercise(@Param('id') id: string, @Headers('user_id') personalId: string) {
    return await this.service.delete(id, personalId)
  }
}
