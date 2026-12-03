# Servidor reserva e recuperação

Como manter um segundo computador pronto para assumir se o servidor do escritório parar (backlog
129), e como recuperar tudo num computador novo. As duas coisas usam a **cópia externa do backup**
(backlog 121): o banco, os documentos e a chave dos anexos vão para outro lugar, cifrados com a
**senha da cópia**.

## A senha da cópia

- É escolhida pelo sócio em Servidor e dados → Cópia externa, com pelo menos 12 caracteres.
- **Anote e guarde fora do computador**, por exemplo num cofre de senhas e em papel no cofre do
  escritório. Sem ela ninguém abre a cópia, nem o suporte.
- Trocar a senha vale para as próximas cópias. As antigas continuam com a senha antiga.

## Servidor reserva

1. No computador reserva, instale o SciAdv no modo **Só neste computador**.
2. Compartilhe uma pasta do reserva na rede, por exemplo `C:\SciAdvCopia` como `\\RESERVA\SciAdvCopia`,
   com permissão de escrita para o usuário do Windows do servidor.
3. No servidor, em Servidor e dados:
   - Cópia externa → Numa pasta → `\\RESERVA\SciAdvCopia`, com a senha da cópia.
   - Backup → Backup automático → **a cada 1 ou 2 horas**. É o atraso máximo do reserva.
4. Em Cópia externa, confira o "Em dia". Uma vez por mês, o SciAdv baixa a cópia e confere se ela
   abre com a senha e é igual ao backup local. Se a cópia parar, os sócios recebem um aviso.

### Quando o servidor parar

1. No reserva, abra o SciAdv e entre com um sócio. Ainda é o banco de demonstração ou o do primeiro
   acesso.
2. Em Servidor e dados → Cópia externa, escolha a pasta local `C:\SciAdvCopia` e a mesma senha, com o
   envio automático **desligado**.
3. Em "Trazer uma cópia", escolha a mais recente, digite RESTAURAR e aguarde o "Pronto".
4. Feche o SciAdv (ícone perto do relógio → Sair) e abra de novo. O banco e os documentos são do
   escritório, e a chave dos anexos é importada sozinha.
5. Ícone perto do relógio → Mudar o modo de conexão → **Servidor do escritório**. Nos outros
   computadores, conecte ao novo endereço.
6. Ligue de novo a cópia externa, agora deste computador para outro destino.

## Computador novo, depois de perder o servidor

É o mesmo roteiro, com o destino que estava configurado: a pasta do OneDrive ou do Google Drive já
sincronizada no computador novo, um HD externo ou o S3, com a mesma chave de acesso. Tudo o que foi
feito depois da cópia escolhida se perde. Por isso vale manter o backup frequente e a cópia externa
em dia.
