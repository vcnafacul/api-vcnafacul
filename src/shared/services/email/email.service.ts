/* istanbul ignore file */
import { Injectable, Logger, Optional } from '@nestjs/common';
import { format } from 'date-fns';
import * as nodemailer from 'nodemailer';
import * as hbs from 'nodemailer-express-handlebars';
import * as path from 'path';
import { DataSource, In } from 'typeorm';
import { EmailWhitelist } from 'src/modules/email-whitelist/email-whitelist.entity';
import { Geolocation } from 'src/modules/geo/geo.entity';
import { User } from 'src/modules/user/user.entity';
import { EnvService } from 'src/shared/modules/env/env.service';
import { EMAIL_CONFIG } from 'src/shared/config/email.config';
import { sendBulkNotification } from './templates/bulk-notification';
import { sendEmailConfirmEmail } from './templates/confirm-email';
import { sendGeoEmail } from './templates/create-geo';
import { sendEmailDeclaredInterest } from './templates/declared-interest';
import { sendEmailDeclaredInterestBulk } from './templates/declared-interest-bulk';
import { sendEmail } from './templates/reset-password';
import { sendEmailWaitingList } from './templates/waiting-list';
import { sendEssayReviewNotification } from './templates/essay-review-notification';
import { sendEmailConviteColaborador } from './templates/convite-colaborador';
import { sendRepresentativeInviteEmail } from './templates/representative-invite';
import { sendEmailAlteracaoCadastral } from './templates/alteracao-cadastral';
import {
  collectRecipients,
  MailOptions,
  replaceFromAddress,
  splitByWhitelist,
} from './email-routing';

@Injectable()
export class EmailService {
  // Fachada com sendMail: escolhe o SMTP por destinatário (ver route).
  private transporter: { sendMail: (options: MailOptions) => Promise<void> };
  private blockedTransporter;
  // SMTP "liberado" para a whitelist — só existe fora de produção.
  private releasedTransporter = null;
  private readonly logger = new Logger(EmailService.name);

  constructor(
    private envService: EnvService,
    @Optional() private dataSource?: DataSource,
  ) {
    const isProd = this.envService.get('NODE_ENV') === 'production';
    const useFakeSmtp =
      !isProd && this.envService.get('USE_SMTP_FAKE') === true;

    this.blockedTransporter = nodemailer.createTransport({
      host: useFakeSmtp
        ? this.envService.get('SMTP_FAKE_HOST')
        : this.envService.get('SMTP_HOST'),
      port: useFakeSmtp
        ? Number(this.envService.get('SMTP_FAKE_PORT'))
        : Number(this.envService.get('SMTP_PORT')),
      secure: !useFakeSmtp,
      ...(useFakeSmtp
        ? {}
        : {
            auth: {
              user: this.envService.get('SMTP_USERNAME'),
              pass: this.envService.get('SMTP_PASSWORD'),
            },
          }),
    });

    if (useFakeSmtp) {
      this.logger.warn('SMTP_FAKE ativo: usando fake SMTP sem autenticação');
    }

    const releasedHost = this.envService.get('SMTP_RELEASED_HOST');
    if (useFakeSmtp && releasedHost && this.dataSource) {
      const port = Number(this.envService.get('SMTP_RELEASED_PORT'));
      this.releasedTransporter = nodemailer.createTransport({
        host: releasedHost,
        port,
        secure: port === 465,
        auth: {
          user: this.envService.get('SMTP_RELEASED_USERNAME'),
          pass: this.envService.get('SMTP_RELEASED_PASSWORD'),
        },
      });
      this.logger.warn(
        'SMTP liberado ativo: e-mails da whitelist saem pelo SMTP real',
      );
    }

    const templatePath = path.resolve(this.envService.get('TEMPLATE_EMAIL'));
    const handlebarOptions = {
      viewEngine: {
        partialsDir: templatePath,
        defaultLayout: false,
      },
      viewPath: templatePath,
    };
    this.blockedTransporter.use('compile', hbs(handlebarOptions));
    this.releasedTransporter?.use('compile', hbs(handlebarOptions));

    this.transporter = { sendMail: (options) => this.route(options) };
  }

  /**
   * Sem SMTP liberado, tudo segue pelo transporter de sempre. Com ele, os
   * destinatários da whitelist recebem uma cópia pelo liberado e os demais
   * (incluindo BCC fixo e o "to" falso dos envios em massa) ficam no fake.
   */
  private async route(options: MailOptions): Promise<void> {
    if (!this.releasedTransporter) {
      await this.blockedTransporter.sendMail(options);
      return;
    }

    const whitelist = await this.findWhitelisted(collectRecipients(options));
    const { released, blocked } = splitByWhitelist(options, (a) =>
      whitelist.has(a),
    );

    if (blocked) await this.blockedTransporter.sendMail(blocked);
    if (released) {
      released.from = replaceFromAddress(
        released.from,
        this.envService.get('SMTP_RELEASED_USERNAME'),
      );
      await this.releasedTransporter.sendMail(released);
    }
  }

  private async findWhitelisted(emails: string[]): Promise<Set<string>> {
    if (!emails.length) return new Set();
    const rows = await this.dataSource.getRepository(EmailWhitelist).find({
      where: { email: In(emails), isActived: true },
      select: ['email'],
    });
    return new Set(rows.map((r) => r.email.toLowerCase()));
  }

  /**
   * Divide uma lista em chunks menores
   */
  private chunkArray<T>(array: T[], chunkSize: number): T[][] {
    const chunks: T[][] = [];
    for (let i = 0; i < array.length; i += chunkSize) {
      chunks.push(array.slice(i, i + chunkSize));
    }
    return chunks;
  }

  /**
   * Aguarda um tempo específico (delay)
   */
  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Envia email com retry em caso de falha por rate limiting
   */
  private async sendMailWithRetry(
    mailOptions: object,
    sendFunction: (opts: {
      transporter: any;
      options: object;
    }) => Promise<void>,
    retries = EMAIL_CONFIG.MAX_RETRY_ATTEMPTS,
  ): Promise<void> {
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        await sendFunction({
          transporter: this.transporter,
          options: mailOptions,
        });
        return;
      } catch (error) {
        const isRateLimitError =
          error.message?.includes('ratelimit') ||
          error.message?.includes('451') ||
          error.responseCode === 451;

        if (isRateLimitError && attempt < retries) {
          this.logger.warn(
            `Rate limit detectado. Tentativa ${attempt}/${retries}. Aguardando ${EMAIL_CONFIG.RETRY_DELAY_MS}ms...`,
          );
          await this.delay(EMAIL_CONFIG.RETRY_DELAY_MS * attempt); // Exponential backoff
        } else {
          throw error;
        }
      }
    }
  }

  async sendForgotPasswordMail(name: string, email: string, token: string) {
    const resetPasswordUrl = `${this.envService.get(
      'FRONT_URL',
    )}/reset?token=${token}`;
    const mailOptions = {
      from: this.envService.get('MAIL_USERNAME'),
      to: email,
      subject: 'Esqueci a Senha - Você na Facul',
      context: {
        name,
        resetPasswordUrl,
      },
    };

    await sendEmail({ transporter: this.transporter, options: mailOptions });
  }

  async sendEmailGeo({ geo, emails }: { geo: Geolocation; emails: string[] }) {
    const mailOptions = {
      from: this.envService.get('MAIL_USERNAME'),
      bcc: emails,
      subject: 'Cadastro de Cursinho - Você na Facul',
      context: {
        geo,
      },
    };

    await sendGeoEmail({ transporter: this.transporter, options: mailOptions });
  }

  async sendCreateUser(user: User, token: string) {
    const confirmEmailUrl = `${this.envService.get(
      'FRONT_URL',
    )}/confirmEmail?token=${token}`;
    const mailOptions = {
      from: this.envService.get('MAIL_USERNAME'),
      to: user.email,
      subject: 'Confirmação de Email - Você na Facul',
      context: {
        name: user.firstName,
        confirmEmailUrl,
      },
    };

    await sendEmailConfirmEmail({
      transporter: this.transporter,
      options: mailOptions,
    });
  }

  async sendConfirmationStudentRegister(
    studentEmail: string,
    student: object,
    nomeCursinho: string,
  ) {
    const nome_cursinho = nomeCursinho.includes('Cursinho')
      ? nomeCursinho
      : `Cursinho ${nomeCursinho}`;
    const mailOptions = {
      from: this.envService.get('MAIL_USERNAME'),
      to: studentEmail,
      subject: 'Confirmação de Incrição Cursinho - Você na Facul',
      template: 'confirmation-student-register',
      context: {
        student,
        nome_cursinho,
      },
    };
    await this.transporter.sendMail(mailOptions);
  }

  /** Correção cadastral feita pelo cursinho (tickets/068 06). Sem o nome do colaborador. */
  async sendAlteracaoCadastral(dados: {
    email: string;
    nome: string;
    nomeCursinho: string;
    campos: Record<string, { antes: unknown; depois: unknown }>;
    justificativa: string;
  }) {
    const nomeCursinho = dados.nomeCursinho.includes('Cursinho')
      ? dados.nomeCursinho
      : `Cursinho ${dados.nomeCursinho}`;
    await sendEmailAlteracaoCadastral({
      transporter: this.transporter,
      options: {
        from: this.envService.get('MAIL_USERNAME'),
        to: dados.email,
        subject: `Seu cadastro foi corrigido pelo ${nomeCursinho} - Você na Facul`,
        context: {
          nome: dados.nome,
          nomeCursinho,
          campos: dados.campos,
          justificativa: dados.justificativa,
        },
      },
    });
  }

  async sendConviteColaborador(dados: {
    email: string;
    nome: string | null;
    nomeGestor: string;
    nomeCursinho: string;
    funcao: string;
    token: string;
    temConta: boolean;
    validoAte: string;
  }) {
    const nomeCursinho = dados.nomeCursinho.includes('Cursinho')
      ? dados.nomeCursinho
      : `Cursinho ${dados.nomeCursinho}`;
    const url = `${this.envService.get(
      'FRONT_URL',
    )}/convite-colaborador?token=${encodeURIComponent(dados.token)}`;

    await sendEmailConviteColaborador({
      transporter: this.transporter,
      options: {
        from: this.envService.get('MAIL_USERNAME'),
        to: dados.email,
        subject: `Convite para o ${nomeCursinho} - Você na Facul`,
        context: {
          nome: dados.nome,
          nomeGestor: dados.nomeGestor,
          nomeCursinho,
          funcao: dados.funcao,
          url,
          temConta: dados.temConta,
          validoAte: dados.validoAte,
        },
      },
    });
  }

  /** Convite para representar o cursinho (tickets/075 02); a página é a mesma. */
  async sendRepresentativeInvite(dados: {
    email: string;
    nome: string | null;
    nomeCursinho: string;
    token: string;
    temConta: boolean;
    validoAte: string;
  }) {
    const nomeCursinho = dados.nomeCursinho.includes('Cursinho')
      ? dados.nomeCursinho
      : `Cursinho ${dados.nomeCursinho}`;
    const url = `${this.envService.get(
      'FRONT_URL',
    )}/convite-colaborador?token=${encodeURIComponent(dados.token)}`;

    await sendRepresentativeInviteEmail({
      transporter: this.transporter,
      options: {
        from: this.envService.get('MAIL_USERNAME'),
        to: dados.email,
        subject: `Convite para representar o ${nomeCursinho} - Você na Facul`,
        context: {
          nome: dados.nome,
          nomeCursinho,
          url,
          temConta: dados.temConta,
          validoAte: dados.validoAte,
        },
      },
    });
  }

  async sendWaitingList(
    students: {
      position: number;
      name: string;
      email: string;
    }[],
    prepCourse: string,
  ) {
    const prepCourseName = prepCourse.includes('Cursinho')
      ? prepCourse
      : `Cursinho ${prepCourse}`;

    const emails = students.map((s) => s.email);
    const allEmails = [...emails, 'cursinho.ufscar@vcnafacul.com.br'];

    // Divide em chunks para evitar rate limiting
    const emailChunks = this.chunkArray(
      allEmails,
      EMAIL_CONFIG.MAX_BCC_PER_EMAIL,
    );

    this.logger.log(
      `Enviando lista de espera para ${allEmails.length} destinatários em ${emailChunks.length} chunks`,
    );

    for (let i = 0; i < emailChunks.length; i++) {
      const chunk = emailChunks[i];

      const mailOptions = {
        from: this.envService.get('MAIL_USERNAME'),
        to: this.envService.get('MAIL_USERNAME'),
        bcc: chunk,
        subject: `Atualização Lista de Espera ${prepCourseName} - Você na Facul`,
        context: {
          students,
          prepCourseName,
        },
      };

      try {
        await this.sendMailWithRetry(mailOptions, sendEmailWaitingList);
        this.logger.log(
          `Chunk ${i + 1}/${emailChunks.length} enviado com sucesso (${chunk.length} destinatários)`,
        );
      } catch (error) {
        this.logger.error(
          `Erro ao enviar chunk ${i + 1}/${emailChunks.length}: ${error.message}`,
        );
        throw error;
      }

      // Delay entre chunks (exceto no último)
      if (i < emailChunks.length - 1) {
        await this.delay(EMAIL_CONFIG.DELAY_BETWEEN_CHUNKS_MS);
      }
    }
  }

  async sendDeclaredInterest(
    students_name: string,
    students_email: string,
    prepCourse: string,
    limitDate: Date,
    inscriptionId: string,
  ) {
    const prepCourseName = prepCourse.includes('Cursinho')
      ? prepCourse
      : `Cursinho ${prepCourse}`;
    const date = format(limitDate, 'dd/MM/yyyy');
    const declaredInterestUrl = `${this.envService.get(
      'FRONT_URL',
    )}/declarar-interesse/${inscriptionId}`;
    const mailOptions = {
      from: this.envService.get('MAIL_USERNAME'),
      to: students_email,
      bcc: 'cursinho.ufscar@vcnafacul.com.br',
      subject: `Declaração de Interesse ${prepCourseName} - Vocé na Facul`,
      context: {
        students_name,
        declaredInterestUrl,
        prepCourseName,
        date,
      },
    };

    await sendEmailDeclaredInterest({
      transporter: this.transporter,
      options: mailOptions,
    });
  }

  async sendDeclaredInterestBulk(
    bccList: string[],
    prepCourse: string,
    limitDate: Date,
    inscriptionId: string,
  ) {
    const prepCourseName = prepCourse.includes('Cursinho')
      ? prepCourse
      : `Cursinho ${prepCourse}`;
    const date = format(limitDate, 'dd/MM/yyyy');
    const declaredInterestUrl = `${this.envService.get(
      'FRONT_URL',
    )}/declarar-interesse/${inscriptionId}`;

    // Divide em chunks para evitar rate limiting
    const emailChunks = this.chunkArray(
      bccList,
      EMAIL_CONFIG.MAX_BCC_PER_EMAIL,
    );

    this.logger.log(
      `Enviando interesse declarado em lote para ${bccList.length} destinatários em ${emailChunks.length} chunks`,
    );

    for (let i = 0; i < emailChunks.length; i++) {
      const chunk = emailChunks[i];

      const mailOptions = {
        from: this.envService.get('MAIL_USERNAME'),
        to: this.envService.get('MAIL_USERNAME'),
        bcc: chunk,
        subject: `Declaração de Interesse ${prepCourseName} - Você na Facul`,
        context: {
          declaredInterestUrl,
          prepCourseName,
          date,
        },
      };

      try {
        await this.sendMailWithRetry(
          mailOptions,
          sendEmailDeclaredInterestBulk,
        );
        this.logger.log(
          `Chunk ${i + 1}/${emailChunks.length} enviado com sucesso (${chunk.length} destinatários)`,
        );
      } catch (error) {
        this.logger.error(
          `Erro ao enviar chunk ${i + 1}/${emailChunks.length}: ${error.message}`,
        );
        throw error;
      }

      // Delay entre chunks (exceto no último)
      if (i < emailChunks.length - 1) {
        await this.delay(EMAIL_CONFIG.DELAY_BETWEEN_CHUNKS_MS);
      }
    }
  }

  async sendBulkNotification(
    bccList: string[],
    subject: string,
    message: string,
  ): Promise<{ success: number; failed: number; errors: string[] }> {
    // Divide em chunks para evitar rate limiting do SMTP
    const emailChunks = this.chunkArray(
      bccList,
      EMAIL_CONFIG.MAX_BCC_PER_EMAIL,
    );

    this.logger.log(
      `Iniciando envio de notificação em massa para ${bccList.length} destinatários em ${emailChunks.length} chunks`,
    );

    const result = {
      success: 0,
      failed: 0,
      errors: [] as string[],
    };

    for (let i = 0; i < emailChunks.length; i++) {
      const chunk = emailChunks[i];

      const mailOptions = {
        from: this.envService.get('MAIL_USERNAME'),
        to: this.envService.get('MAIL_USERNAME'), // destinatário "falso" para enviar via BCC
        bcc: chunk,
        subject: `Você na Facul - ${subject}`,
        context: {
          message,
        },
      };

      try {
        await this.sendMailWithRetry(mailOptions, sendBulkNotification);
        result.success += chunk.length;
        this.logger.log(
          `Chunk ${i + 1}/${emailChunks.length} enviado com sucesso (${chunk.length} destinatários)`,
        );
      } catch (error) {
        result.failed += chunk.length;
        result.errors.push(
          `Chunk ${i + 1}: ${error.message} (${chunk.length} destinatários)`,
        );
        this.logger.error(
          `Erro ao enviar chunk ${i + 1}/${emailChunks.length}: ${error.message}`,
        );
        // Continua para o próximo chunk mesmo em caso de erro
      }

      // Delay entre chunks (exceto no último)
      if (i < emailChunks.length - 1) {
        this.logger.debug(
          `Aguardando ${EMAIL_CONFIG.DELAY_BETWEEN_CHUNKS_MS}ms antes do próximo chunk...`,
        );
        await this.delay(EMAIL_CONFIG.DELAY_BETWEEN_CHUNKS_MS);
      }
    }

    this.logger.log(
      `Envio em massa concluído: ${result.success} sucesso, ${result.failed} falhas`,
    );

    return result;
  }

  /**
   * Envia notificação em massa de forma assíncrona (em background)
   * Útil para não bloquear a requisição HTTP
   */
  async sendBulkNotificationAsync(
    bccList: string[],
    subject: string,
    message: string,
  ): Promise<void> {
    // Executa em background sem aguardar
    this.sendBulkNotification(bccList, subject, message).catch((error) => {
      this.logger.error(`Erro no envio em massa assíncrono: ${error.message}`);
    });
  }

  async sendEssayReviewEmail(
    studentEmail: string,
    context: {
      studentName: string;
      reviewerName: string;
      themeTitle: string;
      totalScore: number;
      comp1Score: number;
      comp2Score: number;
      comp3Score: number;
      comp4Score: number;
      comp5Score: number;
      reviewUrl: string;
    },
  ): Promise<void> {
    try {
      const options = {
        from: `Voce na Facul <${this.envService.get('MAIL_USERNAME')}>`,
        to: studentEmail,
        subject: `Sua redacao foi revisada — ${context.themeTitle}`,
        context,
      };
      await sendEssayReviewNotification({
        transporter: this.transporter,
        options,
      });
    } catch (error) {
      this.logger.error('Erro ao enviar email de revisao de redacao', error);
    }
  }
}
