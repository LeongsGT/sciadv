-- Régua de cobrança: separar "reservei para mandar" de "mandei".
--
-- A reserva existe para o cliente não receber a mesma cobrança duas vezes quando o vigia e o botão
-- "executar agora" caem no mesmo instante: quem reserva o par (lançamento, dia, canal) é quem
-- manda. Só que a reserva gravava enviado_em = now() antes de falar com o servidor de e-mail, e a
-- lista de "já enviados" olhava qualquer linha da tabela. Duas consequências ruins:
--
--   1. Se a API cai entre a reserva e o envio, a linha fica marcada como enviada e o lembrete nunca
--      sai — o cliente não é avisado e ninguém percebe.
--   2. Se o e-mail falha por motivo passageiro (servidor fora do ar), a linha continua na lista e o
--      lembrete também não é tentado de novo.
--
-- Agora reservado_em diz desde quando alguém está tentando, e enviado_em só é gravado depois que a
-- mensagem saiu de verdade. Uma reserva abandonada volta a ficar disponível passado o tempo de
-- carência, que é o que conserta o caso da queda.
alter table app.lembretes_cobranca add column if not exists reservado_em timestamptz;

-- As linhas que já existem foram enviadas de fato (ou falharam e registraram erro): nada a migrar
-- além de deixar reservado_em nulo, que é o que `add column` já faz.
