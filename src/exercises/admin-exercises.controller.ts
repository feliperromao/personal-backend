import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Put, UploadedFile, UseGuards, UseInterceptors, UsePipes, ValidationPipe } from '@nestjs/common';
import { AuthGuard } from '@src/guards/auth.guard';
import { Roles } from '@src/guards/roles.decorator';
import { RolesGuard } from '@src/guards/roles.guard';
import { USER_TYPE } from '@src/users/enum/user.type';
import { ExercisesService } from './exercises.service';
import { DefaultExerciseInput, UpdateDefaultExerciseInput, UpdateDefaultExerciseStatusInput } from './inputs/default-exercise.input';
import { ExerciseVideoUploadInterceptor } from './exercise-video-upload.interceptor';

@Roles(USER_TYPE.ADMIN)
@UseGuards(AuthGuard, RolesGuard)
@UsePipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }))
@Controller('admin/exercises')
export class AdminExercisesController {
  constructor(private readonly service: ExercisesService) {}

  @Get()
  list() {
    return this.service.getDefaultExercises();
  }

  @Post()
  @UseInterceptors(ExerciseVideoUploadInterceptor)
  create(@Body() body: DefaultExerciseInput, @UploadedFile() video?: Express.Multer.File) {
    return this.service.createDefault(body, video);
  }

  @Put(':id')
  @UseInterceptors(ExerciseVideoUploadInterceptor)
  update(@Param('id') id: string, @Body() body: UpdateDefaultExerciseInput, @UploadedFile() video?: Express.Multer.File) {
    return this.service.updateDefault(id, body, video);
  }

  @Patch(':id/status')
  updateStatus(@Param('id') id: string, @Body() body: UpdateDefaultExerciseStatusInput) {
    return this.service.updateDefaultStatus(id, body.active);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  delete(@Param('id') id: string) {
    return this.service.deleteDefault(id);
  }
}
