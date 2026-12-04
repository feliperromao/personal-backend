import { BadRequestException } from '@nestjs/common';
import { measurementFields, StudentMeasurementInput } from './input/student-measurement.input';

export type StudentMeasurement = StudentMeasurementInput & { id: string };

export function prepareStudentMeasurement(id: string, input: StudentMeasurementInput): StudentMeasurement {
  const values = Object.fromEntries(measurementFields.flatMap((field) => (
    typeof input[field] === 'number' ? [[field, input[field]]] : []
  )));
  if (!Object.keys(values).length) throw new BadRequestException('Informe pelo menos uma medida.');
  if (Object.values(values).some((value) => Number(value.toFixed(2)) !== value)) {
    throw new BadRequestException('Informe medidas com até duas casas decimais.');
  }
  return { id, measured_on: input.measured_on, ...values };
}
