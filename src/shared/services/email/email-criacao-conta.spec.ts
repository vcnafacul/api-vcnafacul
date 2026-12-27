import { EmailService } from './email.service';
import { sendEmailConfirmEmail } from './templates/confirm-email';

// o Jest não renderiza o template (import dinâmico do react-email)
jest.mock('./templates/confirm-email', () => ({
  sendEmailConfirmEmail: jest.fn(),
}));

it('confirmação de e-mail chama pelo apelido (tickets/073 07a)', async () => {
  const service = Object.create(EmailService.prototype);
  service.envService = { get: () => 'x' };

  await service.sendCreateUser(
    { nickname: 'Aninha', firstName: 'Ana', email: 'ana@x.com' },
    'token',
  );

  expect(sendEmailConfirmEmail).toHaveBeenCalledWith({
    transporter: undefined,
    options: expect.objectContaining({
      to: 'ana@x.com',
      context: expect.objectContaining({ name: 'Aninha' }),
    }),
  });
});
