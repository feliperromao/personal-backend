import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  HttpCode,
  Param,
  Put,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { AuthGuard } from '@src/guards/auth.guard';
import { Roles } from '@src/guards/roles.decorator';
import { RolesGuard } from '@src/guards/roles.guard';
import { USER_TYPE } from '@src/users/enum/user.type';
import {
  FinanceMonthParams,
  FinanceStudentParams,
  SaveStudentPaymentDto,
} from './finance.dto';
import { FinanceService } from './finance.service';

@Controller('finance')
@Roles(USER_TYPE.PERSONAL)
@UseGuards(AuthGuard, RolesGuard)
@UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }))
export class FinanceController {
  constructor(private readonly finance: FinanceService) {}

  @Get(':month')
  @Header('Cache-Control', 'no-store')
  getMonth(
    @Headers('user_id') personalId: string,
    @Param() { month }: FinanceMonthParams,
  ) {
    return this.finance.getMonth(personalId, month);
  }

  @Put(':month/students/:studentId')
  @HttpCode(204)
  savePayment(
    @Headers('user_id') personalId: string,
    @Param() { month, studentId }: FinanceStudentParams,
    @Body() payment: SaveStudentPaymentDto,
  ) {
    return this.finance.savePayment(
      personalId,
      month,
      studentId.toLowerCase(),
      payment,
    );
  }

  @Delete(':month/students/:studentId')
  @HttpCode(204)
  removePayment(
    @Headers('user_id') personalId: string,
    @Param() { month, studentId }: FinanceStudentParams,
  ) {
    return this.finance.removePayment(
      personalId,
      month,
      studentId.toLowerCase(),
    );
  }
}
