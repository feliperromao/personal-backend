import { Body, Controller, Delete, Get, Header, Headers, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, Query, Req, UseGuards, UsePipes, ValidationPipe } from '@nestjs/common';
import type { Request } from 'express';
import { AuthGuard } from '@src/guards/auth.guard';
import { Roles } from '@src/guards/roles.decorator';
import { RolesGuard } from '@src/guards/roles.guard';
import { USER_TYPE } from '@src/users/enum/user.type';
import { UsersService } from '@src/users/users.service';
import Paginate from '@src/@shared/pagination/paginate';
import HttpLinks from '@src/@shared/http-controls/http-links';
import SearchQueryDto from '@src/@shared/pagination/search-query.dto';
import { CreateSudentInput } from './input/create-student.input';
import { UpdateSudentInput } from './input/update-student.input';
import { StudentAnamnesisInput } from './input/student-anamnesis.input';
import { StudentMeasurementInput } from './input/student-measurement.input';
import { StudentDeletionService } from './student-deletion.service';

@Controller('students')
@Roles(USER_TYPE.PERSONAL)
@UseGuards(AuthGuard, RolesGuard)
@UsePipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }))
export class StudentsController {
  constructor(
    private readonly usersService: UsersService,
    private readonly deletion: StudentDeletionService,
  ) {}

  @Get("/")
  @HttpCode(HttpStatus.OK)
  async listStudents(@Headers() headers: any, @Query() query: SearchQueryDto) {
    const { user_id } = headers
    const { search = '', page=1, limit=10 } = query
    const result = await this.usersService.getByPersonal(user_id, search, page, limit)
    return Paginate.create('students', result.data, result.total, page, limit)
  }

  @Get("/list-all")
  @HttpCode(HttpStatus.OK)
  async listAllStudents(@Headers() headers: any) {
    const { user_id } = headers
    return await this.usersService.listAllByPersonal(user_id)
  }

  @Get('me/anamnesis/access')
  @Roles(USER_TYPE.STUDENT)
  @Header('Cache-Control', 'private, no-store')
  getAnamnesisAccess(@Req() request: Request & { user: { show_anamnesis: boolean } }) {
    return { show_anamnesis: request.user.show_anamnesis };
  }

  @Get('me/anamnesis')
  @Roles(USER_TYPE.STUDENT)
  @Header('Cache-Control', 'private, no-store')
  async getOwnAnamnesis(@Headers('user_id') studentId: string) {
    return { data: await this.usersService.getOwnAnamnesis(studentId) };
  }

  @Get(':id/anamnesis')
  @Header('Cache-Control', 'private, no-store')
  async getStudentAnamnesis(@Headers('user_id') personalId: string, @Param('id') id: string) {
    return { data: await this.usersService.getStudentAnamnesis(id, personalId) };
  }

  @Put(':id/anamnesis')
  @Header('Cache-Control', 'private, no-store')
  async updateStudentAnamnesis(
    @Headers('user_id') personalId: string,
    @Param('id') id: string,
    @Body() anamnesis: StudentAnamnesisInput,
  ) {
    return { data: await this.usersService.updateStudentAnamnesis(id, personalId, anamnesis) };
  }

  @Get('me/measurements/access')
  @Roles(USER_TYPE.STUDENT)
  @Header('Cache-Control', 'private, no-store')
  getMeasurementsAccess(@Req() request: Request & { user: { show_measurements: boolean } }) {
    return { show_measurements: request.user.show_measurements };
  }

  @Get('me/measurements')
  @Roles(USER_TYPE.STUDENT)
  @Header('Cache-Control', 'private, no-store')
  async getOwnMeasurements(@Headers('user_id') studentId: string) {
    return { data: await this.usersService.getOwnMeasurements(studentId) };
  }

  @Get(':id/measurements')
  @Header('Cache-Control', 'private, no-store')
  async getStudentMeasurements(@Headers('user_id') personalId: string, @Param('id') id: string) {
    return { data: await this.usersService.getStudentMeasurements(id, personalId) };
  }

  @Put(':id/measurements/:measurementId')
  @Header('Cache-Control', 'private, no-store')
  async saveStudentMeasurement(
    @Headers('user_id') personalId: string,
    @Param('id') id: string,
    @Param('measurementId', new ParseUUIDPipe({ version: '4' })) measurementId: string,
    @Body() input: StudentMeasurementInput,
  ) {
    return { data: await this.usersService.saveStudentMeasurement(id, personalId, measurementId, input) };
  }

  @Post("/")
  @HttpCode(HttpStatus.CREATED)
  async createStudent(@Headers() headers: any, @Body() body: CreateSudentInput) {
    const { user_id } = headers
    const userData = {
      ...body,
      personal_id: user_id
    }

    const data = await this.usersService.createStudent(userData)
    return {
      data,
      _links: HttpLinks.create('students', data.id)
    }
  }

  @Put("/:id")
  @HttpCode(HttpStatus.OK)
  async updateStudent(@Headers() headers: any, @Param('id') id: string, @Body() body: UpdateSudentInput) {
    const { user_id } = headers
    const userData = {...body, id, personal_id: user_id }
    return await this.usersService.updateStudents(userData)
  }

  @Post(':id/access-link')
  @Header('Cache-Control', 'no-store')
  async issueAccessLink(@Headers('user_id') personalId: string, @Param('id') id: string) {
    return this.usersService.issueAccessLink(id, USER_TYPE.STUDENT, personalId);
  }

  @Delete("/:id")
  @HttpCode(204)
  async deleteStudent(@Headers('user_id') personalId: string, @Param('id') id: string) {
    return this.deletion.requestRemoval(id, personalId);
  }
}
