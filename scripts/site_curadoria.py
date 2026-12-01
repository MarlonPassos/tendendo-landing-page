#!/usr/bin/env python3
"""site-curadoria: ponte entre o LinkBoard e a vitrine de ofertas do tendendo.com (plano 39).

Roda na VM 151 como o usuário do OpenBot, sempre com o token de LEITURA da conta `site-curador`. Só biblioteca padrão.
O agente Curador não lê nem grava arquivo: ele chama estes subcomandos e conversa por stdin/stdout.

  exportar              LinkBoard -> candidatos.json (ofertas elegíveis, com as regras fixas)
  candidatos [-c CAT]   imprime os candidatos de forma compacta (para o agente decidir)
  propor                recebe a proposta do agente (JSON no stdin), valida e gera ofertas.json + curadoria.json
  padrao                gera a mesma saída sem o agente (seleção determinística; plano B)
  publicar              abre o PR da vitrine no GitHub e liga o auto-merge nativo (o GitHub mescla se o validador passar)
  validar               valida dois arquivos (sem rede; é o mesmo validador do CI do GitHub)
  parar "<motivo>"      cria a trava PARADO (só o administrador remove)
  status                estado dos arquivos e da trava

Saída de `exportar`/`propor`/`padrao`: uma linha `OK|<json>` ou `ERRO|<codigo>|<detalhe>`. Códigos de saída: 0 ok, 1 erro, 2 uso, 3 trava.
"""
import argparse
import fcntl
import glob
import json
import math
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qs, urlparse

LOJAS = {"Amazon": "amazon", "Mercado Livre": "mercado-livre", "Shopee": "shopee"}
TAG_AMAZON = "tendendo-20"
HOSTS_LINK = {
    "amazon": {"amzn.to", "link.amazon", "amazon.com.br", "www.amazon.com.br"},
    "mercado-livre": {"meli.la", "mercadolivre.com.br", "www.mercadolivre.com.br"},
    "shopee": {"s.shopee.com.br", "shopee.com.br", "www.shopee.com.br"},
}
# A CONFIRMAR com o administrador (30/11/2026); pode ser sobrescrito em SITE_DIR/config.json.
CATEGORIAS_SITE = {
    "casa": ["Casa, Móveis e Decoração", "Eletrodomésticos"],
    "tecnologia": ["Celulares e Telefones", "Câmeras e Acessórios", "Eletrônicos, Áudio e Vídeo", "Games", "Informática"],
    "esporte": ["Esportes e Fitness"],
}
MAX_IDADE = timedelta(days=3)
MAX_POR_CATEGORIA = 12          # itens por categoria na vitrine
MAX_CANDIDATOS_POR_CATEGORIA = 60
MAX_DESTAQUES = 8
MIN_DESTAQUES = 6
MAX_PCT_LOJA = 0.6              # nenhuma loja passa de 60 % de uma categoria
MAX_TITULO_CURTO = 60
QUEDA_BRUSCA = 0.5
# Limites da vitrine: o LinkBoard manda (canal "Site", campo site_settings_effective). Os números acima são o padrão e os TETOS DE SEGURANÇA
# abaixo valem sempre, mesmo se o LinkBoard (ou um arquivo adulterado) pedir mais.
LIMITES_PADRAO = {"max_idade_dias": 3, "destaques_min": 6, "destaques_max": 8, "teto_loja_pct": 60}
LIMITES_FAIXA = {"max_idade_dias": (1, 7), "destaques_min": (0, 12), "destaques_max": (1, 12), "teto_loja_pct": (30, 100)}
PROIBIDOS_TITULO = ("[teste]", "example.com")

STATUS_OK, STATUS_ERRO, STATUS_USO, STATUS_TRAVA = 0, 1, 2, 3


class Erro(Exception):
    def __init__(self, codigo, detalhe, saida=STATUS_ERRO):
        super().__init__(f"{codigo}: {detalhe}")
        self.codigo, self.detalhe, self.saida = codigo, detalhe, saida


# ---------------------------------------------------------------- utilitários
def agora_utc():
    return datetime.now(timezone.utc)


def parse_iso(texto):
    if not texto:
        return None
    try:
        d = datetime.fromisoformat(str(texto).replace("Z", "+00:00"))
    except ValueError:
        return None
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def iso(d):
    return d.astimezone().isoformat(timespec="seconds")


def numero(valor):
    try:
        n = float(valor)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(n) else n


def escrever_atomico(caminho, conteudo):
    pasta = os.path.dirname(caminho)
    os.makedirs(pasta, mode=0o700, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=pasta, prefix=".tmp-")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(conteudo)
        os.chmod(tmp, 0o600)
        os.replace(tmp, caminho)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise


def titulo_curto_auto(titulo):
    """Corte determinístico: antes do 1º ' | ', até 60 caracteres, no limite de palavra."""
    t = re.sub(r"\s+", " ", (titulo or "")).strip().split(" | ")[0].strip(" -,;:")
    if len(t) <= MAX_TITULO_CURTO:
        return t
    corte = t[: MAX_TITULO_CURTO + 1].rsplit(" ", 1)[0].rstrip(" -,;:|")
    return corte or t[:MAX_TITULO_CURTO]


def link_valido(loja, link):
    """Domínio da loja (https) e, na Amazon, a tag tendendo-20 (ou o curto do SiteStripe)."""
    try:
        u = urlparse(link or "")
    except ValueError:
        return False
    host = (u.hostname or "").lower()
    if u.scheme != "https" or u.username or u.password or u.port or host not in HOSTS_LINK.get(loja, set()):
        return False
    if loja == "amazon" and host in {"amazon.com.br", "www.amazon.com.br"}:
        return parse_qs(u.query).get("tag", [""])[0] == TAG_AMAZON
    return True


# ---------------------------------------------------------------- cliente do LinkBoard
class LinkBoard:
    def __init__(self, base, token, timeout=30):
        self.base, self.token, self.timeout = base.rstrip("/"), token, timeout

    def get(self, caminho, params=None):
        url = caminho if caminho.startswith("http") else f"{self.base}/api/v1/{caminho.lstrip('/')}"
        if params:
            url += ("&" if "?" in url else "?") + urllib.parse.urlencode(params)
        req = urllib.request.Request(url, headers={
            "Authorization": f"Bearer {self.token}", "Accept": "application/json", "User-Agent": "site-curadoria/1"})
        for tentativa in range(3):
            try:
                with urllib.request.urlopen(req, timeout=self.timeout) as r:
                    return json.loads(r.read().decode("utf-8"))
            except urllib.error.HTTPError as e:
                e.close()
                if e.code >= 500 and tentativa < 2:
                    continue
                raise Erro("linkboard", f"HTTP {e.code} em {caminho}")
            except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as e:
                if tentativa < 2:
                    continue
                raise Erro("linkboard", f"falha em {caminho}: {e}")

    def todos(self, caminho, params):
        resultado, prox = [], None
        pagina = self.get(caminho, {**params, "page_size": 100})
        while True:
            resultado.extend(pagina.get("results", []))
            prox = pagina.get("next")
            if not prox:
                return resultado
            pagina = self.get(prox)


def ler_env(caminho):
    dados = {}
    with open(caminho, encoding="utf-8") as f:
        for linha in f:
            linha = linha.strip()
            if linha and not linha.startswith("#") and "=" in linha:
                k, v = linha.split("=", 1)
                dados[k.strip()] = v.strip().strip("'\"")
    return dados


def ler_env_opcional(caminho):
    """Como ler_env, mas arquivo ausente vale como vazio (o token pode estar só no Vault)."""
    return ler_env(caminho) if os.path.exists(caminho) else {}


def cliente_do_ambiente():
    arquivo = os.environ.get("LINKBOARD_ENV", "/var/lib/openbot/linkboard-mcp/site-curador.env")
    env = {**ler_env(arquivo), **{k: v for k, v in os.environ.items() if k.startswith(("LINKBOARD_", "BACKEND_"))}} \
        if os.path.exists(arquivo) else dict(os.environ)
    token, base = env.get("LINKBOARD_AGENT_TOKEN"), env.get("BACKEND_BASE_URL")
    if not token or not base:
        raise Erro("sem_credencial", "LINKBOARD_AGENT_TOKEN e BACKEND_BASE_URL não encontrados")
    return LinkBoard(base, token)


# ---------------------------------------------------------------- exportação (regras fixas)
def mapa_categorias(config):
    por_nome = {}
    for slug, nomes in config.get("categorias", CATEGORIAS_SITE).items():
        for nome in nomes:
            por_nome[nome] = slug
    return por_nome


def limites_efetivos(valores=None):
    """Mescla `valores` (do LinkBoard ou do curadoria.json) com o padrão e aplica a faixa de segurança. Valor inválido volta ao padrão."""
    saida = dict(LIMITES_PADRAO)
    for chave, (minimo, maximo) in LIMITES_FAIXA.items():
        v = (valores or {}).get(chave) if isinstance(valores, dict) else None
        if isinstance(v, bool) or not isinstance(v, (int, float)):
            continue
        saida[chave] = int(min(max(v, minimo), maximo))
    if saida["destaques_min"] > saida["destaques_max"]:
        saida["destaques_min"] = saida["destaques_max"]
    return saida


def limites_do_linkboard(lb):
    """Lê os limites da vitrine no canal "Site" do LinkBoard. Devolve (limites, origem); se não der para ler, o padrão com origem 'padrao'."""
    try:
        for canal in lb.todos("channels/", {"type": "site"}):
            if canal.get("type") == "site" and canal.get("is_active", True):
                cfg = canal.get("site_settings_effective")
                if isinstance(cfg, dict) and cfg:
                    return limites_efetivos({
                        "max_idade_dias": cfg.get("max_age_days"), "destaques_min": cfg.get("highlights_min"),
                        "destaques_max": cfg.get("highlights_max"), "teto_loja_pct": cfg.get("store_cap_pct")}), "linkboard"
    except Erro:
        pass
    return limites_efetivos(), "padrao"


def exportar(lb, agora, config=None):
    config = config or {}
    limites, origem_limites = limites_do_linkboard(lb)
    max_idade = timedelta(days=limites["max_idade_dias"])
    cat_por_nome = mapa_categorias(config)
    # A Amazon fica INATIVA no LinkBoard de propósito (trava contra os grupos de WhatsApp): ela só entra na vitrine do site,
    # e suas ofertas ficam em `new` (nunca aprovadas). Qualquer outra loja precisa estar ativa e ter oferta aprovada/publicada.
    todas = [s for s in lb.todos("stores/", {}) if s.get("name") in LOJAS]
    lojas_ativas = {s["id"]: LOJAS[s["name"]] for s in todas if s.get("is_active", True) or LOJAS[s["name"]] == "amazon"}
    amazon_ids = {s["id"] for s in todas if LOJAS[s["name"]] == "amazon"}
    ofertas = {}
    for o in lb.todos("offers/", {"status_list": "approved,published", "has_link": "true", "ordering": "-score"}):
        ofertas.setdefault(o["product"], o)
    # `new` em consulta própria e sem ordenar (a ordenação por score com valores nulos desorganiza a paginação do LinkBoard)
    for o in lb.todos("offers/", {"status_list": "new", "has_link": "true"}):
        if o.get("status") == "new":
            ofertas.setdefault(o["product"], o)
    descartadas = {}

    def descarta(motivo):
        descartadas[motivo] = descartadas.get(motivo, 0) + 1

    candidatos = {slug: [] for slug in config.get("categorias", CATEGORIAS_SITE)}
    for p in lb.todos("products/", {"status": "active", "has_affiliate_url": "true"}):
        oferta = ofertas.get(p["id"])
        if oferta is None:
            continue
        estado = oferta.get("status")
        if estado not in ("approved", "published") and not (estado == "new" and p.get("store") in amazon_ids):
            continue
        loja = lojas_ativas.get(p.get("store"))
        if not loja:
            descarta("loja_inativa_ou_fora_da_vitrine")
            continue
        slug = cat_por_nome.get(p.get("category_name"))
        if not slug:
            descarta("categoria_fora_da_vitrine")
            continue
        if p.get("is_available") is False:
            descarta("indisponivel")
            continue
        if not p.get("image_url", "").startswith("https://"):
            descarta("sem_imagem")
            continue
        titulo = re.sub(r"\s+", " ", p.get("title") or "").strip()
        if not titulo or any(x in titulo.lower() for x in PROIBIDOS_TITULO):
            descarta("titulo_invalido")
            continue
        link = p.get("affiliate_url") or ""
        if not link_valido(loja, link):
            descarta("link_fora_do_dominio_ou_sem_tag")
            continue
        checado = parse_iso(p.get("price_checked_at")) or parse_iso(p.get("last_seen_at"))
        if checado is None or agora - checado > max_idade or checado - agora > timedelta(hours=1):
            descarta("conferencia_antiga_ou_invalida")
            continue
        preco = numero(p.get("price")) if loja != "amazon" and p.get("price_checked_at") else None
        preco = preco if preco and preco > 0 else None
        nota = numero(p.get("rating_score"))
        aval = p.get("rating_count")
        candidatos[slug].append({
            "id": f"{loja}-{p['external_id']}", "loja": loja, "titulo": titulo, "titulo_curto": titulo_curto_auto(titulo),
            "categoria": slug, "imagem": p["image_url"], "link": link,
            "preco": preco, "preco_conferido_em": iso(parse_iso(p["price_checked_at"])) if preco else None,
            "nota": nota if nota and nota > 0 else None, "avaliacoes": aval if isinstance(aval, int) and aval > 0 else None,
            "conferido_em": iso(checado), "destaque": False,
            "_rank": [numero(oferta.get("score")) or 0.0, numero(oferta.get("discount_pct")) or 0.0, nota or 0.0],
        })
    for slug, itens in candidatos.items():
        itens.sort(key=lambda i: tuple(-x for x in i["_rank"]))
        vistos, unicos = set(), []
        for i in itens:  # mesmo id de duas ofertas
            if i["id"] not in vistos:
                vistos.add(i["id"])
                unicos.append(i)
        candidatos[slug] = unicos[:MAX_CANDIDATOS_POR_CATEGORIA]
    return {"gerado_em": iso(agora), "candidatos": candidatos, "descartadas": descartadas, "limites": limites, "origem_dos_limites": origem_limites}


# ---------------------------------------------------------------- seleção e proposta
def teto_da_loja(n, de_outras_lojas, limites=None):
    """Quantos itens de uma loja cabem numa seleção de n: 60 % quando há alternativa; se faltam itens de outras lojas, o resto pode ser dela."""
    return max(int(limites_efetivos(limites)["teto_loja_pct"] / 100 * n), n - de_outras_lojas)


def selecao_padrao(candidatos, limites=None):
    """Plano B determinístico: melhores por categoria, variedade de lojas (60 % quando há alternativa), destaques em rodízio."""
    por_categoria = {}
    for slug, itens in candidatos.items():
        total_loja = _contar(i["loja"] for i in itens)
        escolhidos, por_loja = [], {}
        for i in itens:
            if len(escolhidos) >= MAX_POR_CATEGORIA:
                break
            outras = len(itens) - total_loja[i["loja"]]
            if por_loja.get(i["loja"], 0) >= teto_da_loja(MAX_POR_CATEGORIA, outras, limites):
                continue
            por_loja[i["loja"]] = por_loja.get(i["loja"], 0) + 1
            escolhidos.append(i["id"])
        por_categoria[slug] = escolhidos
    destaques, i = [], 0
    max_dest = limites_efetivos(limites)["destaques_max"]
    while len(destaques) < max_dest and any(i < len(v) for v in por_categoria.values()):
        for v in por_categoria.values():
            if i < len(v) and len(destaques) < max_dest:
                destaques.append(v[i])
        i += 1
    return {"destaques": destaques, **por_categoria, "colecoes": [], "titulos_curtos": {}, "excluidas": {}}


def aplicar_proposta(candidatos, proposta, limites=None):
    """Valida a proposta do agente contra os candidatos e devolve (ofertas, curadoria). Levanta Erro se algo não valer."""
    lim = limites_efetivos(limites)
    por_id = {i["id"]: i for itens in candidatos.values() for i in itens}
    slugs = list(candidatos)
    erros, selecionados = [], []
    for slug in slugs:
        ids = proposta.get(slug) or []
        if not isinstance(ids, list) or len(ids) > MAX_POR_CATEGORIA:
            erros.append(f"{slug}: no máximo {MAX_POR_CATEGORIA} ids")
            continue
        for id_ in ids:
            item = por_id.get(id_)
            if item is None:
                erros.append(f"{slug}: id desconhecido ou fora dos candidatos: {id_}")
            elif item["categoria"] != slug:
                erros.append(f"{id_} é de {item['categoria']}, não de {slug}")
            elif id_ in selecionados:
                erros.append(f"{id_} repetido")
            else:
                selecionados.append(id_)
        lojas = [por_id[i]["loja"] for i in ids if i in por_id]
        if len(lojas) >= 5:
            # itens que o curador excluiu não contam como alternativa de outra loja
            excl = set((proposta.get("excluidas") or {}))
            validos = [i for i in candidatos[slug] if i["id"] not in excl]
            disponiveis = _contar(i["loja"] for i in validos)
            for loja, qtd in _contar(lojas).items():
                if qtd > teto_da_loja(len(lojas), len(validos) - disponiveis.get(loja, 0), lim):
                    erros.append(f"{slug}: {loja} passa de {lim['teto_loja_pct']} % havendo itens de outras lojas")
    destaques = proposta.get("destaques") or []
    if len(destaques) > lim["destaques_max"] or (selecionados and 0 < len(destaques) < min(lim["destaques_min"], len(selecionados))):
        erros.append(f"destaques: de {lim['destaques_min']} a {lim['destaques_max']}")
    for d in destaques:
        if d not in selecionados:
            erros.append(f"destaque fora da seleção: {d}")
    titulos = proposta.get("titulos_curtos") or {}
    for id_, t in titulos.items():
        if id_ not in selecionados:
            erros.append(f"título curto de id fora da seleção: {id_}")
        elif not isinstance(t, str) or not t.strip() or len(t) > MAX_TITULO_CURTO or "R$" in t or any(x in t.lower() for x in PROIBIDOS_TITULO):
            erros.append(f"título curto inválido para {id_}")
    if erros:
        raise Erro("proposta_invalida", "; ".join(erros[:8]))
    ofertas = []
    for id_ in selecionados:
        item = {k: v for k, v in por_id[id_].items() if not k.startswith("_")}
        if id_ in titulos:
            item["titulo_curto"] = titulos[id_].strip()
        item["destaque"] = id_ in destaques
        ofertas.append(item)
    curadoria = {"destaques_do_dia": list(destaques), "excluir": [], "colecoes": proposta.get("colecoes") or [], "limites": lim}
    return ofertas, curadoria


# ---------------------------------------------------------------- validador (também usado no CI)
def validar(ofertas, curadoria, agora, anterior=None):
    erros = []
    if not isinstance(ofertas, list) or not isinstance(curadoria, dict):
        return ["formato: ofertas deve ser lista e curadoria um objeto"]
    lim = limites_efetivos(curadoria.get("limites"))
    max_idade = timedelta(days=lim["max_idade_dias"])
    ids, por_slug = set(), {}
    for n, o in enumerate(ofertas):
        rot = o.get("id", f"#{n}") if isinstance(o, dict) else f"#{n}"
        if not isinstance(o, dict):
            erros.append(f"{rot}: não é objeto")
            continue
        loja, link = o.get("loja"), o.get("link", "")
        if loja not in HOSTS_LINK:
            erros.append(f"{rot}: loja inválida")
            continue
        if o.get("id") in ids:
            erros.append(f"{rot}: id duplicado")
        ids.add(o.get("id"))
        if not re.fullmatch(rf"{re.escape(loja)}-[A-Za-z0-9_.-]+", str(o.get("id", ""))):
            erros.append(f"{rot}: id fora do padrão <loja>-<external_id>")
        if o.get("categoria") not in CATEGORIAS_SITE:
            erros.append(f"{rot}: categoria inválida")
        else:
            por_slug[o["categoria"]] = por_slug.get(o["categoria"], 0) + 1
        for campo in ("titulo", "imagem", "link", "conferido_em"):
            if not isinstance(o.get(campo), str) or not o[campo].strip():
                erros.append(f"{rot}: falta {campo}")
        texto = " ".join(str(o.get(c, "")) for c in ("titulo", "titulo_curto", "link", "imagem")).lower()
        if any(x in texto for x in PROIBIDOS_TITULO):
            erros.append(f"{rot}: contém item de teste ou example.com")
        if not str(o.get("imagem", "")).startswith("https://"):
            erros.append(f"{rot}: imagem precisa ser https")
        if not link_valido(loja, link):
            erros.append(f"{rot}: link fora do domínio da loja ou sem a tag {TAG_AMAZON}")
        if loja == "amazon" and (o.get("preco") is not None or o.get("preco_conferido_em") is not None):
            erros.append(f"{rot}: Amazon não pode ter preço")
        if o.get("preco") is not None and (numero(o["preco"]) is None or numero(o["preco"]) <= 0 or not o.get("preco_conferido_em")):
            erros.append(f"{rot}: preço exige valor positivo e preco_conferido_em")
        c = parse_iso(o.get("conferido_em"))
        if c is None or agora - c > max_idade or c - agora > timedelta(hours=1):
            erros.append(f"{rot}: conferido_em ausente, futuro ou com mais de {lim['max_idade_dias']} dias")
        if len(str(o.get("titulo_curto") or "")) > MAX_TITULO_CURTO:
            erros.append(f"{rot}: titulo_curto passa de {MAX_TITULO_CURTO} caracteres")
        if "R$" in str(o.get("titulo_curto") or ""):
            erros.append(f"{rot}: titulo_curto não leva preço")
    for slug, n in por_slug.items():
        if n > MAX_POR_CATEGORIA:
            erros.append(f"{slug}: {n} ofertas (máximo {MAX_POR_CATEGORIA})")
    for chave in ("destaques_do_dia", "excluir", "colecoes"):
        if not isinstance(curadoria.get(chave), list):
            erros.append(f"curadoria.{chave} deve ser lista")
    for lista in ("destaques_do_dia", "excluir"):
        for id_ in curadoria.get(lista) or []:
            if id_ not in ids:
                erros.append(f"curadoria.{lista}: id inexistente: {id_}")
    if len(curadoria.get("destaques_do_dia") or []) > lim["destaques_max"]:
        erros.append(f"curadoria: mais de {lim['destaques_max']} destaques")
    if isinstance(anterior, list) and len(anterior) >= 6 and len(ofertas) < QUEDA_BRUSCA * len(anterior):
        erros.append(f"queda brusca: {len(anterior)} -> {len(ofertas)} ofertas")
    return erros


# ---------------------------------------------------------------- publicação (PR + auto-merge nativo)
ARQUIVOS_PERMITIDOS = {"src/data/ofertas.json", "src/data/curadoria.json"}
PREFIXO_BRANCH = "vitrine/"


def sem_segredo(texto, segredo):
    return (texto or "").replace(segredo, "***") if segredo else (texto or "")


def git(args, cwd, token, git_url_http):
    """Roda o git sem expor o token na linha de comando: o token só vai pelo ambiente, via GIT_ASKPASS.
    O script de senha fica numa pasta temporária privada, fora do repositório."""
    pasta_tmp = tempfile.mkdtemp(prefix="askpass-")
    askpass = os.path.join(pasta_tmp, "askpass.sh")
    try:
        with open(askpass, "w") as f:
            f.write('#!/bin/sh\ncase "$1" in *sername*) echo x-access-token;; *) echo "$SITE_GIT_TOKEN";; esac\n')
        os.chmod(askpass, stat.S_IRWXU)
        env = {**os.environ, "GIT_ASKPASS": askpass, "SITE_GIT_TOKEN": token or "", "GIT_TERMINAL_PROMPT": "0", "GIT_CONFIG_NOSYSTEM": "1"}
        r = subprocess.run(["git", *args], cwd=cwd, env=env, capture_output=True, text=True, timeout=120)
    finally:
        shutil.rmtree(pasta_tmp, ignore_errors=True)
    if r.returncode != 0:
        raise Erro("git", sem_segredo(f"git {' '.join(args[:2])}: {(r.stderr or r.stdout).strip()[:300]}", token))
    return r.stdout.rstrip("\n")


def api_github(base, token, metodo, caminho, corpo=None):
    req = urllib.request.Request(f"{base.rstrip('/')}{caminho}", method=metodo, headers={
        "Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json", "User-Agent": "site-curadoria/1",
        "Content-Type": "application/json"}, data=json.dumps(corpo).encode() if corpo is not None else None)
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read().decode() or "null")
    except urllib.error.HTTPError as e:
        detalhe = e.read().decode()[:200]
        e.close()
        raise Erro("github", sem_segredo(f"HTTP {e.code} em {caminho}: {detalhe}", token))
    except (urllib.error.URLError, TimeoutError) as e:
        raise Erro("github", sem_segredo(f"falha em {caminho}: {e}", token))


def descricao_pr(novas, antigas, agora):
    ant = {o["id"] for o in antigas}
    atu = {o["id"] for o in novas}
    def lista(ids):
        ids = sorted(ids)
        return ", ".join(f"`{i}`" for i in ids[:20]) + (f" e mais {len(ids) - 20}" if len(ids) > 20 else "") if ids else "nenhuma"
    return (f"Atualização automática da vitrine ({iso(agora)}).\n\n- Ofertas agora: {len(novas)} (antes: {len(antigas)})\n"
            f"- Entram: {lista(atu - ant)}\n- Saem: {lista(ant - atu)}\n\n"
            "Só `src/data/ofertas.json` e `src/data/curadoria.json` mudam. O auto-merge só acontece se o validador passar; "
            "se algo estiver errado, feche este PR e crie o arquivo `PARADO` na VM.")


REPO_PADRAO = "MarlonPassos/tendendo-landing-page"
VAULT_PADRAO = "/var/lib/openbot/.config/OpenBot/agent-api-keys/.vault"


def token_do_vault():
    """Token do GitHub cadastrado como chave de API (GITHUB_TOKEN_SITE) no Vault do OpenBot.
    O OpenBot grava cada chave num arquivo: `.vault/<id-do-agente>/GITHUB_TOKEN_SITE` (item criado pelo agente) ou `.vault/GITHUB_TOKEN_SITE`."""
    raiz = os.environ.get("OPENBOT_VAULT") or VAULT_PADRAO
    candidatos = sorted(glob.glob(os.path.join(glob.escape(raiz), "*", "GITHUB_TOKEN_SITE")), key=lambda c: -os.path.getmtime(c))
    candidatos.append(os.path.join(raiz, "GITHUB_TOKEN_SITE"))
    for caminho in candidatos:
        try:
            with open(caminho, encoding="utf-8") as f:
                valor = f.read().strip()
        except OSError:
            continue
        if valor:
            return valor
    return None


def publicar(pasta, agora, out=print, ambiente=None):
    """Abre o PR com a saída validada e liga o auto-merge. Nunca mescla por conta própria."""
    amb = ambiente if ambiente is not None else ler_env_opcional(os.path.join(pasta.raiz, "github.env"))
    token = token_do_vault() or amb.get("GITHUB_TOKEN")
    repo = amb.get("GITHUB_REPO") or os.environ.get("GITHUB_REPO") or REPO_PADRAO
    if not token or not repo or not re.fullmatch(r"[\w.-]+/[\w.-]+", repo):
        raise Erro("sem_credencial", "sem token do GitHub: cadastre GITHUB_TOKEN_SITE no Vault do OpenBot (ou GITHUB_TOKEN no github.env)")
    url = os.environ.get("SITE_GIT_URL") or f"https://github.com/{repo}.git"
    api = os.environ.get("GITHUB_API") or "https://api.github.com"
    ofertas_p, curad_p = (os.path.join(pasta.saida, n) for n in ("ofertas.json", "curadoria.json"))
    if not (os.path.exists(ofertas_p) and os.path.exists(curad_p)):
        raise Erro("sem_saida", "rode `padrao` ou `propor` antes")
    ofertas, curadoria = ler_json(ofertas_p), ler_json(curad_p)
    erros = validar(ofertas, curadoria, agora)
    if erros:
        raise Erro("validacao", "; ".join(erros[:8]))
    abertos = api_github(api, token, "GET", f"/repos/{repo}/pulls?state=open&per_page=50")
    if any(str(p.get("head", {}).get("ref", "")).startswith(PREFIXO_BRANCH) for p in abertos or []):
        raise Erro("pr_aberto", "já existe um PR da vitrine aberto; resolva ou feche antes de publicar outro")
    clone = os.path.join(pasta.raiz, "repo")
    if os.path.isdir(os.path.join(clone, ".git")):
        git(["remote", "set-url", "origin", url], clone, token, url)
        git(["fetch", "--depth", "20", "origin", "main"], clone, token, url)
    else:
        if os.path.exists(clone):
            shutil.rmtree(clone)
        os.makedirs(os.path.dirname(clone), exist_ok=True)
        git(["clone", "--depth", "20", "--branch", "main", url, clone], pasta.raiz, token, url)
    git(["reset", "--hard", "origin/main"], clone, token, url)
    git(["clean", "-fd"], clone, token, url)
    branch = f"{PREFIXO_BRANCH}{agora.strftime('%Y%m%d-%H%M%S')}"
    git(["checkout", "-B", branch, "origin/main"], clone, token, url)
    dest = os.path.join(clone, "src", "data")
    os.makedirs(dest, exist_ok=True)
    try:
        antigas = ler_json(os.path.join(dest, "ofertas.json"))
    except (OSError, json.JSONDecodeError):
        antigas = []
    queda = validar(ofertas, curadoria, agora, antigas)
    if queda:
        raise Erro("validacao", "; ".join(queda[:8]))
    shutil.copyfile(ofertas_p, os.path.join(dest, "ofertas.json"))
    shutil.copyfile(curad_p, os.path.join(dest, "curadoria.json"))
    mudou = [l for l in git(["status", "--porcelain"], clone, token, url).splitlines() if l.strip()]
    if not mudou:
        out("OK|" + json.dumps({"mudou": False, "motivo": "sem diferença em relação à main"}))
        return STATUS_OK
    arquivos = {l[3:].strip() for l in mudou}
    if not arquivos <= ARQUIVOS_PERMITIDOS:
        raise Erro("arquivos_fora_do_permitido", ", ".join(sorted(arquivos - ARQUIVOS_PERMITIDOS)))
    git(["add", *sorted(arquivos)], clone, token, url)
    git(["-c", "user.name=Curador do Site", "-c", "user.email=curador-site@tendendo.com", "commit", "-m",
         f"chore(vitrine): ofertas de {agora.astimezone().strftime('%d/%m/%Y')}"], clone, token, url)
    git(["push", "origin", f"HEAD:refs/heads/{branch}"], clone, token, url)
    pr = api_github(api, token, "POST", f"/repos/{repo}/pulls", {
        "title": f"chore(vitrine): ofertas de {agora.astimezone().strftime('%d/%m/%Y')}", "head": branch, "base": "main",
        "body": descricao_pr(ofertas, antigas, agora)})
    auto, motivo = False, None
    try:
        r = api_github(api, token, "POST", "/graphql", {
            "query": "mutation($id:ID!){enablePullRequestAutoMerge(input:{pullRequestId:$id,mergeMethod:SQUASH}){pullRequest{number}}}",
            "variables": {"id": pr["node_id"]}})
        auto = not (r or {}).get("errors")
        motivo = None if auto else str(r["errors"])[:200]
    except Erro as e:
        motivo = e.detalhe
    out("OK|" + json.dumps({"mudou": True, "pr": pr.get("html_url"), "auto_merge": auto, "aviso": motivo}, ensure_ascii=False))
    return STATUS_OK



# ---------------------------------------------------------------- ajustes simples do site (auto-merge com limites)
PREFIXO_AJUSTE = "ajuste/"
AJUSTE_PERMITIDO = (r"src/data/site\.ts", r"src/styles/global\.css", r"src/app/.+\.tsx", r"src/components/.+\.tsx")
AJUSTE_MAX_ARQUIVOS = 8
AJUSTE_MAX_LINHAS = 200
AJUSTE_PROIBIDO = re.compile(r"dangerouslySetInnerHTML|<script|\beval\s*\(|new Function|document\.cookie|\bfetch\s*\(|XMLHttpRequest|"
                             r"process\.env|child_process|localStorage|sendBeacon|\bimport\s*\(|\brequire\s*\(")
HOSTS_AJUSTE = {"tendendo.com", "www.tendendo.com", "wa.me", "chat.whatsapp.com", "www.w3.org"} | set().union(*HOSTS_LINK.values())


def validar_ajuste(arquivos, linhas_adicionadas, total_linhas):
    """Regras do ajuste que pode ser mesclado sozinho: só texto/estilo/componentes, sem código perigoso e sem links novos para outros sites."""
    erros = []
    fora = sorted(a for a in arquivos if not any(re.fullmatch(r, a) for r in AJUSTE_PERMITIDO))
    if fora:
        erros.append("arquivos fora do permitido: " + ", ".join(fora[:6]))
    if not arquivos:
        erros.append("o ajuste não muda nenhum arquivo")
    if len(arquivos) > AJUSTE_MAX_ARQUIVOS:
        erros.append(f"{len(arquivos)} arquivos (máximo {AJUSTE_MAX_ARQUIVOS})")
    if total_linhas > AJUSTE_MAX_LINHAS:
        erros.append(f"{total_linhas} linhas mudadas (máximo {AJUSTE_MAX_LINHAS})")
    for linha in linhas_adicionadas:
        if AJUSTE_PROIBIDO.search(linha):
            erros.append(f"trecho proibido: {linha.strip()[:80]}")
            break
    for linha in linhas_adicionadas:
        for host in re.findall(r"(?:https?:)?//([A-Za-z0-9.-]+)", linha):
            if host.lower() not in HOSTS_AJUSTE:
                erros.append(f"endereço não permitido: {host}")
    return erros


def ler_diff_git(clone, base, staged=False):
    """Arquivos, linhas adicionadas e total de linhas mudadas em relação a `base` (sem rede)."""
    def rodar(*a):
        r = subprocess.run(["git", *a], cwd=clone, capture_output=True, text=True, timeout=60)
        if r.returncode != 0:
            raise Erro("git", (r.stderr or r.stdout).strip()[:300])
        return r.stdout
    extra = ["--cached"] if staged else []
    arquivos = [l for l in rodar("diff", *extra, "--name-only", "--no-renames", base).splitlines() if l]
    numstat = rodar("diff", *extra, "--numstat", "--no-renames", base).splitlines()
    total = sum(int(l.split("\t")[0]) + int(l.split("\t")[1]) for l in numstat if l.split("\t")[0].isdigit() and l.split("\t")[1].isdigit())
    if any(l.startswith("-\t-") for l in numstat):
        raise Erro("binario", "ajuste não pode mexer em arquivo binário")
    adicionadas = [l[1:] for l in rodar("diff", *extra, "-U0", "--no-renames", base).splitlines() if l.startswith("+") and not l.startswith("+++")]
    return arquivos, adicionadas, total


def ligar_auto_merge(api, token, pr):
    try:
        r = api_github(api, token, "POST", "/graphql", {
            "query": "mutation($id:ID!){enablePullRequestAutoMerge(input:{pullRequestId:$id,mergeMethod:SQUASH}){pullRequest{number}}}",
            "variables": {"id": pr["node_id"]}})
        return (not (r or {}).get("errors")), (None if not (r or {}).get("errors") else str((r or {})["errors"])[:200])
    except Erro as e:
        return False, e.detalhe


def ajustar(pasta, agora, titulo, diff, out=print, ambiente=None):
    """Aplica um diff (stdin) numa branch ajuste/..., valida o que mudou, abre o PR e liga o auto-merge. Nunca mescla por conta própria."""
    titulo = (titulo or "").strip()
    if not titulo or len(titulo) > 80 or "\n" in titulo:
        raise Erro("titulo", "informe um título de uma linha, até 80 caracteres")
    if not diff.strip() or len(diff) > 200_000:
        raise Erro("diff", "envie o diff (git diff) no stdin, até 200 KB")
    if re.search(r"^(old mode|new mode|GIT binary patch|rename (from|to)|copy (from|to)|new file mode 120000)", diff, re.M):
        raise Erro("diff", "o diff tem mudança de permissão, link simbólico, renomeação ou binário; não é permitido")
    amb = ambiente if ambiente is not None else ler_env_opcional(os.path.join(pasta.raiz, "github.env"))
    token = token_do_vault() or amb.get("GITHUB_TOKEN")
    repo = amb.get("GITHUB_REPO") or os.environ.get("GITHUB_REPO") or REPO_PADRAO
    if not token or not re.fullmatch(r"[\w.-]+/[\w.-]+", repo):
        raise Erro("sem_credencial", "sem token do GitHub: cadastre GITHUB_TOKEN_SITE no Vault do OpenBot")
    url = os.environ.get("SITE_GIT_URL") or f"https://github.com/{repo}.git"
    api = os.environ.get("GITHUB_API") or "https://api.github.com"
    abertos = api_github(api, token, "GET", f"/repos/{repo}/pulls?state=open&per_page=50")
    if any(str(p.get("head", {}).get("ref", "")).startswith(PREFIXO_AJUSTE) for p in abertos or []):
        raise Erro("pr_aberto", "já existe um PR de ajuste aberto; espere ele ser mesclado ou feche-o")
    clone = os.path.join(pasta.raiz, "repo")
    if os.path.isdir(os.path.join(clone, ".git")):
        git(["remote", "set-url", "origin", url], clone, token, url)
        git(["fetch", "--depth", "20", "origin", "main"], clone, token, url)
    else:
        if os.path.exists(clone):
            shutil.rmtree(clone)
        os.makedirs(os.path.dirname(clone), exist_ok=True)
        git(["clone", "--depth", "20", "--branch", "main", url, clone], pasta.raiz, token, url)
    git(["reset", "--hard", "origin/main"], clone, token, url)
    git(["clean", "-fd"], clone, token, url)
    branch = f"{PREFIXO_AJUSTE}{agora.strftime('%Y%m%d-%H%M%S')}"
    git(["checkout", "-B", branch, "origin/main"], clone, token, url)
    arq_diff = os.path.join(pasta.raiz, "ajuste.diff")
    escrever_atomico(arq_diff, diff if diff.endswith("\n") else diff + "\n")
    try:
        git(["apply", "--check", arq_diff], clone, token, url)
        git(["apply", arq_diff], clone, token, url)
    finally:
        try:
            os.remove(arq_diff)
        except OSError:
            pass
    git(["add", "-A"], clone, token, url)
    arquivos, adicionadas, total = ler_diff_git(clone, "origin/main", staged=True)
    erros = validar_ajuste(arquivos, adicionadas, total)
    if erros:
        git(["reset", "--hard", "origin/main"], clone, token, url)
        raise Erro("validacao", "; ".join(erros[:6]))
    git(["-c", "user.name=Curador do Site", "-c", "user.email=curador-site@tendendo.com", "commit", "-m", f"chore(site): {titulo}"], clone, token, url)
    git(["push", "origin", f"HEAD:refs/heads/{branch}"], clone, token, url)
    pr = api_github(api, token, "POST", f"/repos/{repo}/pulls", {
        "title": f"chore(site): {titulo}", "head": branch, "base": "main",
        "body": (f"Ajuste simples do site feito pelo Curador ({iso(agora)}).\n\nArquivos: " + ", ".join(f"`{a}`" for a in arquivos) +
                 f"\nLinhas mudadas: {total}\n\nO auto-merge só acontece se `validar-vitrine` passar (regras de arquivos permitidos, testes e build).")})
    auto, motivo = ligar_auto_merge(api, token, pr)
    out("OK|" + json.dumps({"pr": pr.get("html_url"), "arquivos": arquivos, "auto_merge": auto, "aviso": motivo}, ensure_ascii=False))
    return STATUS_OK


def limpar_branches(pasta, out=print, ambiente=None):
    """Apaga no GitHub as branches vitrine/ e ajuste/ cujo PR já foi mesclado. Nunca toca em outra branch nem em PR aberto."""
    amb = ambiente if ambiente is not None else ler_env_opcional(os.path.join(pasta.raiz, "github.env"))
    token = token_do_vault() or amb.get("GITHUB_TOKEN")
    repo = amb.get("GITHUB_REPO") or os.environ.get("GITHUB_REPO") or REPO_PADRAO
    if not token or not re.fullmatch(r"[\w.-]+/[\w.-]+", repo):
        raise Erro("sem_credencial", "sem token do GitHub: cadastre GITHUB_TOKEN_SITE no Vault do OpenBot")
    api = os.environ.get("GITHUB_API") or "https://api.github.com"
    branches = api_github(api, token, "GET", f"/repos/{repo}/branches?per_page=100") or []
    apagadas, mantidas = [], []
    for b in branches:
        nome = b.get("name", "")
        if not nome.startswith((PREFIXO_BRANCH, PREFIXO_AJUSTE)):
            continue
        prs = api_github(api, token, "GET", f"/repos/{repo}/pulls?state=all&head={repo.split('/')[0]}:{urllib.parse.quote(nome, safe='')}&per_page=5") or []
        if prs and all(p.get("merged_at") for p in prs):
            api_github(api, token, "DELETE", f"/repos/{repo}/git/refs/heads/{nome}")
            apagadas.append(nome)
        else:
            mantidas.append(nome)
    out("OK|" + json.dumps({"apagadas": apagadas, "mantidas": mantidas}, ensure_ascii=False))
    return STATUS_OK



def verificar_amazon(lb, out=print):
    """Trava de segurança: a Amazon só pode estar no site. Falha se a política da loja permitir qualquer tipo de canal além de `site`
    (o LinkBoard 0.42+ bloqueia no backend o envio a canais não permitidos; esta é a segunda conferência)."""
    amazon = [x for x in lb.todos("stores/", {}) if x.get("name") == "Amazon"]
    if not amazon:
        out("ERRO|amazon_fora_do_site|loja Amazon não encontrada no LinkBoard")
        return STATUS_ERRO
    problemas = []
    for loja in amazon:
        tipos = loja.get("allowed_channel_types")
        if tipos is None:
            problemas.append("o LinkBoard não informa allowed_channel_types (versão antiga?); não dá para garantir que a Amazon só vá ao site")
        elif set(tipos) - {"site"}:
            problemas.append("a Amazon permite canais além do site: " + ", ".join(sorted(set(tipos) - {"site"})))
    if problemas:
        out("ERRO|amazon_fora_do_site|" + "; ".join(problemas))
        return STATUS_ERRO
    estado = "ativa" if any(x.get("is_active") for x in amazon) else "inativa"
    out(f"OK|amazon só no site: tipos permitidos = site (loja {estado})")
    return STATUS_OK


# ---------------------------------------------------------------- comandos
class Pasta:
    def __init__(self, raiz):
        self.raiz = raiz
        self.candidatos = os.path.join(raiz, "candidatos.json")
        self.saida = os.path.join(raiz, "saida")
        self.proposta = os.path.join(raiz, "proposta.json")
        self.trava = os.path.join(raiz, "PARADO")

    def garantir(self):
        os.makedirs(self.raiz, mode=0o700, exist_ok=True)
        if os.stat(self.raiz).st_mode & 0o077:
            raise Erro("permissao", f"{self.raiz} precisa ser 700")

    def parado(self):
        if os.path.exists(self.trava):
            with open(self.trava, encoding="utf-8") as f:
                return f.read().strip()[:200] or "sem motivo"
        return None


def ler_json(caminho):
    with open(caminho, encoding="utf-8") as f:
        return json.load(f)


def config_da_pasta(pasta):
    caminho = os.path.join(pasta.raiz, "config.json")
    return ler_json(caminho) if os.path.exists(caminho) else {}


def gravar_saida(pasta, ofertas, curadoria, agora):
    erros = validar(ofertas, curadoria, agora)
    if erros:
        raise Erro("validacao", "; ".join(erros[:8]))
    escrever_atomico(os.path.join(pasta.saida, "ofertas.json"), json.dumps(ofertas, ensure_ascii=False, indent=2) + "\n")
    escrever_atomico(os.path.join(pasta.saida, "curadoria.json"), json.dumps(curadoria, ensure_ascii=False, indent=2) + "\n")


def resumo_candidatos(dados):
    return {"gerado_em": dados["gerado_em"], "por_categoria": {s: len(v) for s, v in dados["candidatos"].items()},
            "por_loja": _contar(i["loja"] for v in dados["candidatos"].values() for i in v), "descartadas": dados["descartadas"]}


def _contar(itens):
    c = {}
    for i in itens:
        c[i] = c.get(i, 0) + 1
    return c


def executar(args, pasta, lb_factory=cliente_do_ambiente, agora=None, stdin=None, out=print):
    agora = agora or agora_utc()
    cmd = args.comando
    if cmd == "status":
        dados = {"pasta": pasta.raiz, "parado": pasta.parado(), "candidatos": os.path.exists(pasta.candidatos),
                 "saida": sorted(os.listdir(pasta.saida)) if os.path.isdir(pasta.saida) else []}
        if dados["candidatos"]:
            dados["resumo"] = resumo_candidatos(ler_json(pasta.candidatos))
        out("OK|" + json.dumps(dados, ensure_ascii=False))
        return STATUS_OK
    if cmd == "validar":
        ofertas, curadoria = ler_json(args.ofertas), ler_json(args.curadoria)
        anterior = ler_json(args.anterior) if args.anterior else None
        when = parse_iso(args.agora) if args.agora else agora
        erros = validar(ofertas, curadoria, when, anterior)
        for e in erros:
            out(f"ERRO|validacao|{e}")
        if not erros:
            out(f"OK|{len(ofertas)} ofertas válidas")
        return STATUS_ERRO if erros else STATUS_OK
    if cmd == "verificar-amazon":
        return verificar_amazon(lb_factory(), out)
    if cmd == "validar-ajuste":
        arquivos, adicionadas, total = ler_diff_git(args.repo, args.base)
        erros = validar_ajuste(arquivos, adicionadas, total)
        for e in erros:
            out(f"ERRO|validacao|{e}")
        if not erros:
            out(f"OK|ajuste válido: {len(arquivos)} arquivo(s), {total} linha(s)")
        return STATUS_ERRO if erros else STATUS_OK
    pasta.garantir()
    if cmd == "parar":
        escrever_atomico(pasta.trava, f"{iso(agora)} {args.motivo}\n")
        out("OK|trava criada; só o administrador remove")
        return STATUS_OK
    motivo = pasta.parado()
    if motivo:
        out(f"ERRO|parado|{motivo}")
        return STATUS_TRAVA
    config = config_da_pasta(pasta)
    with open(os.path.join(pasta.raiz, ".lock"), "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if cmd == "publicar":
            return publicar(pasta, agora, out)
        if cmd == "limpar":
            return limpar_branches(pasta, out)
        if cmd == "ajustar":
            return ajustar(pasta, agora, args.titulo, (stdin or sys.stdin).read(), out)
        if cmd == "exportar":
            dados = exportar(lb_factory(), agora, config)
            escrever_atomico(pasta.candidatos, json.dumps(dados, ensure_ascii=False))
            out("OK|" + json.dumps(resumo_candidatos(dados), ensure_ascii=False))
            return STATUS_OK
        if not os.path.exists(pasta.candidatos):
            raise Erro("sem_candidatos", "rode `site-curadoria exportar` antes")
        dados = ler_json(pasta.candidatos)
        gerado = parse_iso(dados.get("gerado_em"))
        if gerado is None or agora - gerado > timedelta(hours=24):
            raise Erro("candidatos_velhos", "a exportação tem mais de 24 h; rode `exportar` de novo")
        if cmd == "candidatos":
            saida = {}
            for slug, itens in dados["candidatos"].items():
                if args.categoria and slug != args.categoria:
                    continue
                saida[slug] = [{"id": i["id"], "loja": i["loja"], "titulo_curto": i["titulo_curto"], "nota": i["nota"],
                                "avaliacoes": i["avaliacoes"], "idade_h": round((agora - parse_iso(i["conferido_em"])).total_seconds() / 3600, 1)}
                               for i in itens]
            out("OK|" + json.dumps(saida, ensure_ascii=False))
            return STATUS_OK
        if cmd == "padrao":
            proposta = selecao_padrao(dados["candidatos"], dados.get("limites"))
        else:  # propor
            try:
                proposta = json.loads((stdin or sys.stdin).read())
            except json.JSONDecodeError as e:
                raise Erro("json", f"proposta não é JSON: {e}")
            if not isinstance(proposta, dict):
                raise Erro("json", "a proposta deve ser um objeto")
        ofertas, curadoria = aplicar_proposta(dados["candidatos"], proposta, dados.get("limites"))
        gravar_saida(pasta, ofertas, curadoria, agora)
        escrever_atomico(pasta.proposta, json.dumps({"em": iso(agora), "origem": cmd, "proposta": proposta}, ensure_ascii=False))
        out("OK|" + json.dumps({"ofertas": len(ofertas), "destaques": len(curadoria["destaques_do_dia"]),
                                "por_categoria": _contar(o["categoria"] for o in ofertas),
                                "por_loja": _contar(o["loja"] for o in ofertas)}, ensure_ascii=False))
        return STATUS_OK


def montar_parser():
    p = argparse.ArgumentParser(prog="site-curadoria", description="Curadoria da vitrine de ofertas do tendendo.com")
    sub = p.add_subparsers(dest="comando", required=True)
    sub.add_parser("exportar")
    c = sub.add_parser("candidatos")
    c.add_argument("-c", "--categoria", choices=list(CATEGORIAS_SITE))
    sub.add_parser("propor")
    sub.add_parser("padrao")
    sub.add_parser("publicar")
    sub.add_parser("verificar-amazon", help="falha se a Amazon estiver ativa ou tiver oferta fora de `new` (trava contra os grupos)")
    sub.add_parser("limpar", help="apaga no GitHub as branches vitrine/ e ajuste/ já mescladas")
    aj = sub.add_parser("ajustar", help="aplica um diff (stdin) em ajuste/..., abre o PR e liga o auto-merge")
    aj.add_argument("titulo")
    va = sub.add_parser("validar-ajuste", help="valida o que mudou em relação à base (usado no CI)")
    va.add_argument("--base", default="origin/main")
    va.add_argument("--repo", default=".")
    v = sub.add_parser("validar")
    v.add_argument("--ofertas", required=True)
    v.add_argument("--curadoria", required=True)
    v.add_argument("--anterior")
    v.add_argument("--agora", help="ISO 8601 (testes)")
    pa = sub.add_parser("parar")
    pa.add_argument("motivo")
    sub.add_parser("status")
    return p


def main(argv=None):
    args = montar_parser().parse_args(argv)
    pasta = Pasta(os.environ.get("SITE_DIR", "/var/lib/openbot/site"))
    try:
        return executar(args, pasta)
    except Erro as e:
        print(f"ERRO|{e.codigo}|{e.detalhe}")
        return e.saida
    except BlockingIOError:
        print("ERRO|ocupado|outra execução em andamento")
        return STATUS_ERRO


if __name__ == "__main__":
    sys.exit(main())
