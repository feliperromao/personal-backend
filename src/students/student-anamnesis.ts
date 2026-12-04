import { BadRequestException } from '@nestjs/common';
import { StudentAnamnesisInput } from './input/student-anamnesis.input';

export type StudentAnamnesis = StudentAnamnesisInput & { updated_at: Date };

export function prepareStudentAnamnesis(input: StudentAnamnesisInput): StudentAnamnesis {
  const answers = Object.fromEntries(
    Object.entries(input ?? {})
      .map(([field, value]) => [field, value?.trim()])
      .filter(([, value]) => Boolean(value)),
  );

  if (!Object.keys(answers).length) {
    throw new BadRequestException('Preencha pelo menos um campo da anamnese.');
  }

  return { ...answers, updated_at: new Date() };
}
