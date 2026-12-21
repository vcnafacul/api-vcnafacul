export enum StatusApplication {
  UnderReview = 'Em Análise',
  Rejected = 'Indeferido',
  Enrolled = 'Matriculado',
  DeclaredInterest = 'Declarou Interesse',
  CalledForEnrollment = 'Convocado para matrícula',
  MissedDeadline = 'Não declarou interesse',
  EnrollmentNotConfirmed = 'Matrícula não confirmada',
  EnrollmentCancelled = 'Matrícula Cancelada',
  SendedDocument = 'Enviado Documento',
  EnrollmentClosed = 'Matrícula Encerrada',
  // tickets/068 04: só tipo de `log_student` (correção cadastral feita pelo
  // cursinho). Nunca vai para `student_course.applicationStatus`.
  AlteracaoCadastral = 'Alteração Cadastral',
}
