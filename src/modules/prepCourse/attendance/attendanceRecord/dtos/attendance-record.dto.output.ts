import { AttendancePeriod } from '../enum/attendance-period.enum';

/** Uma chamada no histórico da turma, e a que acabou de ser criada. */
export interface AttendanceRecordDtoOutput {
  id: string;
  registeredAt: Date;
  period: AttendancePeriod;
  createdAt: Date;
  updatedAt: Date;
  registeredBy: {
    name: string;
    /**
     * Os dados são do colaborador, não da conta. Só existe para o client
     * antigo, que monta o nome daqui: sai depois do tickets/074 07 no ar.
     */
    user: { firstName: string; lastName: string };
  };
}
