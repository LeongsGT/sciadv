-- Satisfação ao sócio: separar "reservei para mandar" de "mandou".
--
-- A reserva do mês evita o envio dobrado quando o vigia das 8h cruza com o "enviar agora". Só que a
-- linha nascia com enviado_em = now() por padrão, ou seja, reservar já dizia "enviado". Se o
-- servidor de e-mail estivesse fora do ar naquele instante, o resumo nunca saía e nunca era tentado
-- de novo: a rotina mensal pula qualquer mês que já tenha linha. O sócio ficava sem o e-mail, e
-- ninguém sabia.
--
-- Agora reservado_em diz desde quando alguém está tentando, enviado_em só é gravado quando a
-- mensagem sai de verdade, e tentativas conta as tentativas frustradas. Sem e-mail configurado, o
-- resumo não fica tentando para sempre: depois de algumas tentativas o SciAdv desiste do e-mail e
-- guarda o motivo — o aviso dentro do SciAdv já chegou ao sócio de todo jeito, na mesma transação
-- da reserva.
alter table app.satisfacao_envios add column if not exists reservado_em timestamptz;
alter table app.satisfacao_envios add column if not exists tentativas integer not null default 0;
alter table app.satisfacao_envios add column if not exists ultimo_erro text;
alter table app.satisfacao_envios alter column enviado_em drop not null;
alter table app.satisfacao_envios alter column enviado_em drop default;

-- As linhas que já existem foram enviadas de fato: enviado_em preenchido e nada a tentar.
update app.satisfacao_envios set reservado_em = coalesce(reservado_em, enviado_em) where enviado_em is not null;
