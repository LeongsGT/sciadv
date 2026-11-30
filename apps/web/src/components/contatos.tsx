import { salvarContato } from "@/app/acoes";
import { FormAcao } from "@/components/formularios";
import { campo, rotuloCampo } from "@/lib/estilos";
import type { ContatoFicha } from "@/lib/api";
import { documentoBr, telefoneBr } from "@/lib/formato";

export const CATEGORIAS_CONTATO: Record<string, string> = {
  parte_contraria: "Parte contrária", advogado_adverso: "Advogado(a) da outra parte", perito: "Perito(a)",
  testemunha: "Testemunha", correspondente: "Correspondente", outro: "Outro",
};

/** Formulário de contato (novo ou edição). */
export function FormContato({ c }: { c?: ContatoFicha }) {
  return (
    <FormAcao acao={salvarContato} rotulo={c ? "Salvar" : "Cadastrar contato"} className="grid gap-3 sm:grid-cols-6">
      {c && <input type="hidden" name="id" value={c.id} />}
      <div className="sm:col-span-4">
        <label className={rotuloCampo} htmlFor="ct-nome">Nome *</label>
        <input id="ct-nome" name="nome" required defaultValue={c?.nome} className={campo} />
      </div>
      <div className="sm:col-span-2">
        <label className={rotuloCampo} htmlFor="ct-doc">CPF/CNPJ</label>
        <input id="ct-doc" name="documento" defaultValue={c?.documento ? documentoBr(c.documento) : ""} className={campo} />
      </div>
      <fieldset className="sm:col-span-6">
        <legend className={rotuloCampo}>É *</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {Object.entries(CATEGORIAS_CONTATO).map(([v, r]) => (
            <label key={v} className="flex items-center gap-1.5"><input type="checkbox" name="categorias" value={v} defaultChecked={c?.categorias.includes(v)} /> {r}</label>
          ))}
        </div>
      </fieldset>
      <div className="sm:col-span-2">
        <label className={rotuloCampo} htmlFor="ct-oab">OAB (se advogado)</label>
        <input id="ct-oab" name="oab" defaultValue={c?.oab ?? ""} placeholder="123456/MG" className={campo} />
      </div>
      <div className="sm:col-span-2">
        <label className={rotuloCampo} htmlFor="ct-tel">Telefone</label>
        <input id="ct-tel" name="telefone" defaultValue={c?.telefone ? telefoneBr(c.telefone) : ""} className={campo} />
      </div>
      <div className="sm:col-span-2">
        <label className={rotuloCampo} htmlFor="ct-email">E-mail</label>
        <input id="ct-email" name="email" type="email" defaultValue={c?.email ?? ""} className={campo} />
      </div>
      <div className="sm:col-span-6">
        <label className={rotuloCampo} htmlFor="ct-obs">Observações</label>
        <textarea id="ct-obs" name="observacoes" rows={2} defaultValue={c?.observacoes ?? ""} className={campo} />
      </div>
    </FormAcao>
  );
}
