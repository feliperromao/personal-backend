import { Body, Controller, Delete, Get, Header, Param, Post, Put, UseGuards, UsePipes, ValidationPipe } from '@nestjs/common';
import { AuthGuard } from '@src/guards/auth.guard';
import { Roles } from '@src/guards/roles.decorator';
import { RolesGuard } from '@src/guards/roles.guard';
import { USER_TYPE } from '@src/users/enum/user.type';
import { UsersService } from '@src/users/users.service';
import { CreatePersonalDto } from './dtos/create-personal.dto';
import { UpdatePersonalDto } from './dtos/update-personal.dto';
import { GrantPersonalTrialDto } from './dtos/grant-personal-trial.dto';
import HttpLinks from '@src/@shared/http-controls/http-links';

@Controller('personals')
@Roles(USER_TYPE.ADMIN)
@UseGuards(AuthGuard, RolesGuard)
@UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }))
export class PersonalsController {
  constructor(private usersService: UsersService) { }

  @Get("/")
  async listAllPersonals() {
    return this.usersService.getAllPersonals();
  }

  @Post("/")
  async createPersonal(@Body() body: CreatePersonalDto) {
    const data = await this.usersService.createPersonal(body)
    return {
      data,
      _links: HttpLinks.create('personals', data.id)
    }
  }

  @Put("/:id")
  async updatePersonal(@Param('id') id: string, @Body() body: UpdatePersonalDto) {
    const userData = { ...body, id }
    return this.usersService.updatePersonal(userData);
  }

  @Put('/:id/trial')
  async grantPersonalTrial(@Param('id') id: string, @Body() body: GrantPersonalTrialDto) {
    return this.usersService.grantPersonalPlanTrial(id, body.subscription_id, body.duration_days);
  }

  @Post(':id/access-link')
  @Header('Cache-Control', 'no-store')
  async issueAccessLink(@Param('id') id: string) {
    return this.usersService.issueAccessLink(id, USER_TYPE.PERSONAL);
  }

  @Delete("/:id")
  async deletePersonal(@Param('id') id: string) {
    return this.usersService.deletePersonal(id);
  }
}
