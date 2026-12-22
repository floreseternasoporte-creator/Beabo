#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
drex-python-core — núcleo Python de servidor de Drex (estilo Meta).

Lo visual sigue en JavaScript; esto es lo que obligatoriamente debe vivir
en el servidor porque el cliente no puede hacerlo de forma fiable:
integridad anti-spam, tendencias reales, sugerencias de personas y
estadísticas del creador. Una sola Lambda Python, solo boto3 del runtime
+ stdlib.

Contrato: Function URL, POST JSON {action, accessToken, ...}
  - integrity_check {text, kind?}      -> {score, decision, reasons[]}
  - trends {limit?}                    -> {trends:[{tag,count,score}], cached}
  - search_suggest {q, limit?}         -> {people:[{username,displayName,avatar?,verified?}]}
  - insights_me {}                     -> {insights:{...solo datos reales...}}
  - captcha_verify {captchaAction, token}   (SIN sesión, pre-login)
        -> {enabled, ok, pass, expiresIn}  Turnstile invisible verificado en
           servidor contra Cloudflare siteverify; pase corto firmado HMAC
           (~5 min, ligado a la acción signup/login/forgot/resend).
  - captcha_pass_check {captchaAction, pass} (SIN sesión)
        -> {enabled, ok}  valida un pase emitido (para el futuro
           presignup trigger de Cognito; ver INFORME de Turnstile).

Auth: access token de Cognito validado con GetUser (mismo patrón que
lambda-drex-data-export). El uid sale SOLO del token verificado.
El cliente obtiene el token con DrexCloud.auth().getAccessToken().
Las acciones captcha_* son pre-login: no llevan accessToken; se
protegen con rate limit por IP y la verificación de Cloudflare.

Datos reales (tabla drex-kv, pk=primer segmento, sk=resto, v=JSON por hoja):
  communityNotes/<postId>/<campo>   content, authorId, timestamp, upvotes,
                                    downvotes, commentsCount, ecosCount,
                                    viewCount, audience/id, groupId
  usernames/<username>              -> uid
  users/<uid>/<campo>               username, displayName/name,
                                    profileImage/photoURL, verified
  notesByAuthor/<uid>/<postId>/t    timestamp del post
  followers/<uid>/<seguidor>/...    following/<uid>/<seguido>/...
  pythonCore/trendsCache            caché de tendencias (TTL lógico 10 min)
  pythonCore/integrity/<uid>/<hash> huellas anti-duplicado (TTL 7 días)
  ratelimit/pycore-...              rate limit (mismo patrón que el resto)

Nada de datos inventados: si un campo no existe en el esquema, se omite.
Nunca se devuelven emails ni datos privados.

Variables de entorno:
  DREX_TABLE     tabla DynamoDB (default: drex-kv)
  CORS_ORIGINS   orígenes separados por coma (default: los oficiales)
  TURNSTILE_SECRET       secret key del widget Turnstile. Sin ella,
                         captcha queda DESACTIVADO (enabled:false) y la
                         app se comporta como antes de existir esta capa.
  CAPTCHA_PASS_SECRET    secreto HMAC de los pases (recomendado, distinto
                         del de Cloudflare; si falta se deriva del secret)
  TURNSTILE_HOSTNAMES    hostnames aceptados, separados por coma
                         (default: los dominios oficiales de Drex)

IAM mínimo: ver README.md (GetItem/Query/PutItem/UpdateItem sobre drex-kv;
Cognito GetUser es API pública con el access token, sin IAM).
"""
import base64
import difflib
import hashlib
import hmac
import json
import os
import re
import secrets
import time
import unicodedata
import urllib.parse
import urllib.request
from datetime import datetime, timezone

try:  # perezoso: los tests usan dobles sin boto3 instalado
    import boto3
except Exception:  # pragma: no cover
    boto3 = None

REGION = os.environ.get("AWS_REGION", "us-east-1")
TABLE_NAME = os.environ.get("DREX_TABLE", "drex-kv")

_ALLOWED_ORIGINS = set(
    o.strip()
    for o in os.environ.get(
        "CORS_ORIGINS",
        "https://floreseternasoporte-creator.github.io,"
        "https://drex.glamworksapps.workers.dev,"
        "https://getdrex.com,"
        "https://www.getdrex.com,"
        "http://localhost:8000",
    ).split(",")
    if o.strip()
)

# Límites por usuario y minuto (ventana fija atómica, fail-open).
RL_USER = {"integrity_check": 30, "trends": 30, "search_suggest": 60,
           "insights_me": 20}
RL_IP_MAX = 180
RL_WINDOW = 60

TRENDS_WINDOW_MS = 48 * 3600 * 1000
TRENDS_HALF_LIFE_H = 12.0
TRENDS_CACHE_S = 600
TRENDS_MIN_COUNT = 2
TRENDS_SCAN_LEAVES = 6000
SEARCH_SCAN_LEAVES = 3000
INSIGHTS_POSTS_CAP = 100
TEXT_MAX = 8000

# ------------------------------------------------- clientes (inyectables) --
_test = {}


def set_test_clients(**kw):
    """Solo tests: inyecta dobles de DynamoDB/Cognito y reloj."""
    _test.update(kw)


def _now_s():
    fn = _test.get("now_s")
    return int(fn()) if fn else int(time.time())


def _boto3_client(name):
    if name in _test:
        return _test[name]
    if boto3 is None:  # pragma: no cover
        raise RuntimeError("boto3 no disponible")
    return boto3.client(name, region_name=REGION)


def _ddb():
    return _test.get("ddb") or _boto3_client("dynamodb")


def _idp():
    return _test.get("idp") or _boto3_client("cognito-idp")


# ------------------------------------------------------------------ utils --
class HttpError(Exception):
    def __init__(self, status, code):
        super().__init__(code)
        self.status = status
        self.code = code


def _origin(event):
    try:
        for k, v in (event.get("headers") or {}).items():
            if str(k).lower() == "origin":
                return v or ""
    except Exception:
        pass
    return ""


def _resp(status, body, origin):
    headers = {"Content-Type": "application/json", "Cache-Control": "no-store",
               "Vary": "Origin"}
    if origin in _ALLOWED_ORIGINS:
        headers["Access-Control-Allow-Origin"] = origin
        headers["Access-Control-Allow-Methods"] = "POST, OPTIONS"
        headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization"
        headers["Access-Control-Max-Age"] = "600"
    return {"statusCode": status, "headers": headers,
            "body": json.dumps(body, ensure_ascii=False)}


def _client_ip(event):
    try:
        return event["requestContext"]["http"]["sourceIp"]
    except Exception:
        return "unknown"


def _parse_body(event):
    raw = event.get("body") or ""
    if event.get("isBase64Encoded"):
        try:
            raw = base64.b64decode(raw).decode("utf-8")
        except Exception:
            raw = ""
    try:
        v = json.loads(raw) if raw else {}
    except Exception:
        return {}
    return v if isinstance(v, dict) else {}


def _strip_accents(s):
    s = unicodedata.normalize("NFKD", s)
    return "".join(c for c in s if not unicodedata.combining(c))


def _norm_text(s):
    return _strip_accents(str(s or "")).lower()


# ------------------------------------------------------------- auth/token --
def verify_token(token):
    """Valida el access token con Cognito GetUser (patrón data-export).
    Devuelve el sub. Token ausente/inválido/expirado -> 401."""
    if not token or not isinstance(token, str):
        raise HttpError(401, "invalid_token")
    try:
        r = _idp().get_user(AccessToken=token)
    except Exception:
        raise HttpError(401, "invalid_token")
    sub = r.get("Username") or ""
    if not sub:
        raise HttpError(401, "invalid_token")
    return sub


# ------------------------------------------------------- DynamoDB tipado ---
def _marshal(v):
    if isinstance(v, str):
        return {"S": v}
    if isinstance(v, bool):
        return {"BOOL": v}
    if isinstance(v, (int, float)):
        return {"N": repr(v)}
    if v is None:
        return {"NULL": True}
    if isinstance(v, dict):
        return {"M": {k: _marshal(x) for k, x in v.items()}}
    if isinstance(v, (list, tuple)):
        return {"L": [_marshal(x) for x in v]}
    return {"S": str(v)}


def _unmarshal(tv):
    if not isinstance(tv, dict):
        return tv
    if "S" in tv:
        return tv["S"]
    if "N" in tv:
        try:
            n = float(tv["N"])
            return int(n) if n == int(n) else n
        except Exception:
            return 0
    if "BOOL" in tv:
        return bool(tv["BOOL"])
    if "NULL" in tv:
        return None
    if "M" in tv:
        return {k: _unmarshal(x) for k, x in tv["M"].items()}
    if "L" in tv:
        return [_unmarshal(x) for x in tv["L"]]
    return None


def _item_plain(item):
    return {k: _unmarshal(v) for k, v in (item or {}).items()}


def _parse_v(plain_item):
    raw = (plain_item or {}).get("v")
    if raw is None:
        return None
    if isinstance(raw, str):
        try:
            return json.loads(raw)
        except Exception:
            return raw
    return raw


def get_v(pk, sk):
    r = _ddb().get_item(TableName=TABLE_NAME,
                        Key={"pk": {"S": pk}, "sk": {"S": sk}})
    return _parse_v(_item_plain(r.get("Item")))


def put_v(pk, sk, obj, ttl=None):
    item = {"pk": {"S": pk}, "sk": {"S": sk},
            "v": {"S": json.dumps(obj, ensure_ascii=False)}}
    if ttl:
        item["ttl"] = {"N": str(int(ttl))}
    _ddb().put_item(TableName=TABLE_NAME, Item=item)


def query_leaves(pk, prefix=None, cap=1000, descending=False):
    """Hojas (sk, valor) de una pk, opcionalmente con prefijo de sk.
    Acotado por `cap` hojas leídas; pagina con LastEvaluatedKey."""
    out = []
    kwargs = {
        "TableName": TABLE_NAME,
        "KeyConditionExpression": "pk = :pk",
        "ExpressionAttributeValues": {":pk": {"S": pk}},
        "ScanIndexForward": not descending,
        "Limit": min(cap, 1000),
    }
    if prefix:
        kwargs["KeyConditionExpression"] += " AND begins_with(sk, :pre)"
        kwargs["ExpressionAttributeValues"][":pre"] = {"S": prefix}
    while len(out) < cap:
        r = _ddb().query(**kwargs)
        for it in r.get("Items", []):
            plain = _item_plain(it)
            out.append((plain.get("sk") or "", _parse_v(plain)))
            if len(out) >= cap:
                break
        lek = r.get("LastEvaluatedKey")
        if not lek or len(out) >= cap:
            break
        kwargs["ExclusiveStartKey"] = lek
        kwargs["Limit"] = min(cap - len(out), 1000)
    return out[:cap]


def _err_code(exc):
    try:
        return exc.response.get("Error", {}).get("Code", "")
    except Exception:
        return ""


def _rate_limited(scope, key_id, max_n):
    """Ventana fija atómica (mismo patrón que username-resolve/data-export).
    Fail-open ante errores de BD: nunca bloquea por un fallo nuestro."""
    if not key_id:
        return False
    now = _now_s()
    key = {"pk": {"S": "ratelimit"}, "sk": {"S": "%s/%s" % (scope, key_id)}}
    ddb = _ddb()
    try:
        ddb.update_item(
            TableName=TABLE_NAME, Key=key,
            UpdateExpression="SET #c = :one, #e = :exp, #t = :ttl",
            ConditionExpression="attribute_not_exists(pk) OR #e < :now",
            ExpressionAttributeNames={"#c": "c", "#e": "e", "#t": "ttl"},
            ExpressionAttributeValues={
                ":one": {"N": "1"}, ":exp": {"N": str(now + RL_WINDOW)},
                ":ttl": {"N": str(now + RL_WINDOW + 300)},
                ":now": {"N": str(now)},
            },
        )
        return False
    except Exception as e:
        if _err_code(e) != "ConditionalCheckFailedException":
            return False
    try:
        r = ddb.update_item(
            TableName=TABLE_NAME, Key=key,
            UpdateExpression="ADD #c :inc SET #t = :ttl",
            ExpressionAttributeNames={"#c": "c", "#t": "ttl"},
            ExpressionAttributeValues={
                ":inc": {"N": "1"},
                ":ttl": {"N": str(now + RL_WINDOW + 300)},
            },
            ReturnValues="UPDATED_NEW",
        )
        attrs = _item_plain(r.get("Attributes"))
        return int(attrs.get("c") or 0) > max_n
    except Exception:
        return False


# ------------------------------------------------- 1. integridad anti-spam --
_URL_RE = re.compile(r"(https?://|www\.)[^\s]+", re.I)
_MENTION_RE = re.compile(r"@[a-z0-9][a-z0-9._-]{1,29}", re.I)
_HASHTAG_RE = re.compile(r"#([\w]{2,48})", re.UNICODE)
_REPEAT_RE = re.compile(r"(.)\1{7,}", re.S)

# Patrones de estafa obvios ES/EN (frases, no palabras sueltas: un post
# normal sobre dinero o premios no debe marcarse).
_SCAM_PATTERNS = [
    r"gana\s+dinero\s+(facil|rapido|desde\s+casa|sin\s+invertir)",
    r"dinero\s+gratis", r"free\s+money", r"make\s+money\s+fast",
    r"duplica\s+tu\s+(dinero|inversion|bitcoin|crypto)",
    r"double\s+your\s+(money|bitcoin|crypto|investment)",
    r"crypto\s+giveaway", r"sorteo\s+de\s+(bitcoin|crypto|cripto)",
    r"inversion\s+garantizada", r"guaranteed\s+(profit|returns|income)",
    r"ganancias\s+garantizadas", r"premio\s+garantizado",
    r"ganaste\s+un\s+(iphone|premio|telefono)", r"you\s+(have\s+)?won\s+(an?\s+)?(iphone|prize|gift)",
    r"envia\s+(bitcoin|btc|dinero)\s+(a|y\s+recibe)", r"send\s+(bitcoin|btc)\s+(to|and\s+receive)",
    r"trabaja\s+desde\s+casa\s+y\s+gana", r"work\s+from\s+home\s+and\s+earn",
    r"reclama\s+tu\s+premio\s+ahora", r"claim\s+your\s+prize\s+now",
    r"sin\s+riesgo\s+y\s+ganancias", r"risk[-\s]free\s+profit",
]
_SCAM_RE = [re.compile(p) for p in _SCAM_PATTERNS]


def _integrity_score(text):
    """Puntuación pura (sin BD). Devuelve (score, reasons)."""
    score = 0
    reasons = []
    norm = _norm_text(text)

    n_links = len(list(_URL_RE.finditer(text)))
    if n_links >= 5:
        score += 40; reasons.append("many_links")
    elif n_links >= 3:
        score += 25; reasons.append("many_links")
    elif n_links == 2:
        score += 10; reasons.append("many_links")

    n_mentions = len(set(m.group(0).lower() for m in _MENTION_RE.finditer(text)))
    if n_mentions >= 10:
        score += 35; reasons.append("many_mentions")
    elif n_mentions >= 6:
        score += 20; reasons.append("many_mentions")
    elif n_mentions >= 4:
        score += 10; reasons.append("many_mentions")

    n_tags = len(set(t.lower() for t in _HASHTAG_RE.findall(text)))
    if n_tags >= 15:
        score += 30; reasons.append("many_hashtags")
    elif n_tags >= 10:
        score += 18; reasons.append("many_hashtags")
    elif n_tags >= 6:
        score += 8; reasons.append("many_hashtags")

    longest = 0
    for m in _REPEAT_RE.finditer(text):
        longest = max(longest, len(m.group(0)))
    if longest >= 12:
        score += 20; reasons.append("repeated_chars")
    elif longest >= 8:
        score += 10; reasons.append("repeated_chars")

    letters = [c for c in text if c.isalpha()]
    if len(letters) >= 20:
        caps = sum(1 for c in letters if c.isupper()) / len(letters)
        if caps > 0.8:
            score += 20; reasons.append("shouting")
        elif caps > 0.6:
            score += 10; reasons.append("shouting")

    scam_hits = sum(1 for rx in _SCAM_RE if rx.search(norm))
    if scam_hits:
        score += min(60, 30 * scam_hits)
        reasons.append("scam_pattern")

    return score, reasons


def _duplicate_hash(text):
    """Huella del texto normalizado: sin enlaces/menciones/hashtags ni
    puntuación, para cazar el mismo spam con retoques mínimos."""
    t = _norm_text(text)
    t = _URL_RE.sub(" ", t)
    t = _MENTION_RE.sub(" ", t)
    t = _HASHTAG_RE.sub(" ", t)
    t = re.sub(r"[^a-z0-9 ]+", " ", t)
    t = re.sub(r"(.)\1{2,}", r"\1\1", t)
    t = re.sub(r"\s+", " ", t).strip()
    if len(t) < 20:
        return None
    return hashlib.sha256(t.encode("utf-8")).hexdigest()[:32]


def action_integrity(uid, body):
    text = body.get("text")
    if not isinstance(text, str) or not text.strip():
        raise HttpError(400, "invalid_request")
    text = text[:TEXT_MAX]
    score, reasons = _integrity_score(text)

    h = _duplicate_hash(text)
    if h:
        sk = "integrity/%s/%s" % (uid, h)
        now = _now_s()
        try:
            prev = get_v("pythonCore", sk)
            count = 0
            if isinstance(prev, dict) and now - int(prev.get("ts") or 0) < 86400:
                count = int(prev.get("count") or 0)
            if count >= 2:
                score += 55; reasons.append("duplicate_text")
            elif count == 1:
                score += 35; reasons.append("duplicate_text")
            put_v("pythonCore", sk, {"ts": now, "count": count + 1},
                  ttl=now + 7 * 86400)
        except Exception:
            pass  # la huella es best-effort; nunca rompe la publicación

    score = max(0, min(100, score))
    decision = "block" if score >= 70 else "review" if score >= 35 else "allow"
    return {"score": score, "decision": decision, "reasons": reasons}


# ------------------------------------------------------ 2. tendencias -----
def _group_post_leaves(leaves):
    """Agrupa hojas communityNotes en {postId: {campo: valor}}.
    Tolera también el formato objeto completo (sk=postId, v=dict)."""
    posts = {}
    for sk, v in leaves:
        parts = sk.split("/")
        pid = parts[0]
        if not pid:
            continue
        post = posts.setdefault(pid, {})
        if len(parts) == 1 and isinstance(v, dict):
            post.update(v)
        elif len(parts) == 2:
            post[parts[1]] = v
        elif len(parts) >= 3:
            node = post
            for seg in parts[1:-1]:
                node = node.setdefault(seg, {})
                if not isinstance(node, dict):
                    break
            else:
                node[parts[-1]] = v
    return posts


def _compute_trends(now_ms, limit):
    # sk descendente = posts más recientes primero (push-keys cronológicas).
    leaves = query_leaves("communityNotes", cap=TRENDS_SCAN_LEAVES,
                          descending=True)
    posts = _group_post_leaves(leaves)
    start = now_ms - TRENDS_WINDOW_MS
    by_tag = {}
    for post in posts.values():
        if post.get("groupId") or post.get("deleted"):
            continue
        aud = post.get("audience")
        if isinstance(aud, dict) and aud.get("id") not in (None, "public"):
            continue  # solo contenido público alimenta tendencias
        ts = post.get("timestamp")
        if not isinstance(ts, (int, float)) or not (start <= ts <= now_ms):
            continue
        content = post.get("content") or post.get("title") or ""
        if not isinstance(content, str):
            continue
        tags = set(t.lower() for t in _HASHTAG_RE.findall(content))
        if not tags:
            continue
        age_h = (now_ms - ts) / 3600000.0
        weight = 0.5 ** (age_h / TRENDS_HALF_LIFE_H)
        for tag in tags:
            r = by_tag.setdefault(tag, {"tag": tag, "count": 0, "score": 0.0})
            r["count"] += 1
            r["score"] += weight
    out = [r for r in by_tag.values() if r["count"] >= TRENDS_MIN_COUNT]
    for r in out:
        r["score"] = round(r["score"], 3)
    out.sort(key=lambda r: (-r["score"], -r["count"], r["tag"]))
    return out[:limit]


def action_trends(body):
    try:
        limit = int(body.get("limit") or 10)
    except Exception:
        limit = 10
    limit = max(1, min(20, limit))
    now = _now_s()
    try:
        cache = get_v("pythonCore", "trendsCache")
    except Exception:
        cache = None
    if isinstance(cache, dict) and now - int(cache.get("computedAt") or 0) < TRENDS_CACHE_S:
        trends = cache.get("trends") or []
        return {"trends": trends[:limit], "cached": True}
    trends = _compute_trends(now * 1000, 20)
    try:
        put_v("pythonCore", "trendsCache",
              {"computedAt": now, "trends": trends}, ttl=now + 86400)
    except Exception:
        pass
    return {"trends": trends[:limit], "cached": False}


# ------------------------------------------- 3. sugerencias de personas ---
def _public_profile(uid, username):
    """Solo campos públicos reales; avatar solo si es URL http(s) corta
    (los data: URL enormes no viajan en sugerencias)."""
    # uid es público en Drex (los perfiles se abren por uid); sin él el
    # cliente no podría abrir el perfil sugerido.
    out = {"uid": uid, "username": username}
    name = get_v("users", "%s/displayName" % uid) or get_v("users", "%s/name" % uid)
    if isinstance(name, str) and name.strip():
        out["displayName"] = name.strip()[:80]
    avatar = (get_v("users", "%s/profileImage" % uid)
              or get_v("users", "%s/photoURL" % uid))
    if (isinstance(avatar, str) and avatar.startswith(("https://", "http://"))
            and len(avatar) <= 2048):
        out["avatar"] = avatar
    if get_v("users", "%s/verified" % uid) is True:
        out["verified"] = True
    return out


def action_search_suggest(uid, body):
    q_raw = str(body.get("q") or "").strip().lstrip("@")
    q = _norm_text(q_raw)
    if len(q) < 1:
        raise HttpError(400, "invalid_request")
    try:
        limit = int(body.get("limit") or 10)
    except Exception:
        limit = 10
    limit = max(1, min(10, limit))

    leaves = query_leaves("usernames", cap=SEARCH_SCAN_LEAVES)
    scored = []
    for sk, v in leaves:
        username = sk.split("/")[0]
        if not username or username.startswith("_"):
            continue
        target_uid = v.get("uid") if isinstance(v, dict) else v
        if not isinstance(target_uid, str) or not target_uid:
            continue
        if target_uid == uid:
            continue
        cand = _norm_text(username)
        if cand == q:
            score = 100.0
        elif cand.startswith(q):
            score = 90.0 - min(10, len(cand) - len(q))
        elif q in cand:
            score = 70.0
        else:
            ratio = difflib.SequenceMatcher(None, q, cand).ratio()
            if ratio < 0.55:
                continue
            score = ratio * 60.0
        scored.append((score, username, target_uid))
    scored.sort(key=lambda x: (-x[0], x[1]))
    people = [_public_profile(tuid, uname)
              for _s, uname, tuid in scored[:limit]]
    return {"people": people}


# ------------------------------------------- 4. estadísticas del creador --
def _distinct_second_segment(leaves):
    seen = set()
    for sk, _v in leaves:
        parts = sk.split("/")
        if len(parts) >= 2 and parts[1]:
            seen.add(parts[1])
    return len(seen)


def action_insights(uid):
    now_ms = _now_s() * 1000
    # Índice real de posts del autor: notesByAuthor/<uid>/<postId>/t
    idx = query_leaves("notesByAuthor", prefix="%s/" % uid, cap=5000)
    post_ts = {}
    for sk, v in idx:
        parts = sk.split("/")
        if len(parts) < 2 or not parts[1]:
            continue
        ts = v.get("t") if isinstance(v, dict) else v
        if isinstance(ts, (int, float)):
            post_ts[parts[1]] = ts
        else:
            post_ts.setdefault(parts[1], 0)
    post_ids = sorted(post_ts, key=lambda p: post_ts[p], reverse=True)

    insights = {
        "posts": len(post_ids),
        "postsLast30d": sum(1 for t in post_ts.values()
                            if now_ms - 30 * 86400000 <= t <= now_ms),
        "followers": _distinct_second_segment(
            query_leaves("followers", prefix="%s/" % uid, cap=10000)),
        "following": _distinct_second_segment(
            query_leaves("following", prefix="%s/" % uid, cap=10000)),
    }

    # Agregados sobre los posts recientes (tope honesto, marcado si aplica).
    sample = post_ids[:INSIGHTS_POSTS_CAP]
    if len(post_ids) > len(sample):
        insights["aggregatedPosts"] = len(sample)
        insights["truncated"] = True
    sums = {}
    present = set()
    top = None
    for pid in sample:
        fields = _group_post_leaves(
            query_leaves("communityNotes", prefix="%s/" % pid, cap=80)
        ).get(pid, {})
        for field, key in (("upvotes", "upvotesReceived"),
                           ("downvotes", "downvotesReceived"),
                           ("commentsCount", "commentsReceived"),
                           ("ecosCount", "ecosReceived"),
                           ("viewCount", "viewsReceived")):
            val = fields.get(field)
            if isinstance(val, (int, float)):
                present.add(key)
                sums[key] = sums.get(key, 0) + int(val)
        engagement = int(fields.get("upvotes") or 0) + int(fields.get("commentsCount") or 0)
        if top is None or engagement > top["engagement"]:
            top = {"id": pid, "engagement": engagement,
                   "upvotes": int(fields.get("upvotes") or 0),
                   "comments": int(fields.get("commentsCount") or 0)}
    for key in present:
        insights[key] = sums[key]
    if top and top["engagement"] > 0:
        insights["topPost"] = top
    return {"insights": insights}


# -------------------------------------- 5. Turnstile invisible (pre-login) --
# Superficies sin sesión donde un bot hace daño: crear cuentas en masa
# (signup), bombardear códigos de recuperación (forgot) y de confirmación
# (resend), y probar contraseñas (login, solo tras fallos: lo decide el
# cliente). Dentro de sesión NO va captcha: cuenta + anti-spam + rate
# limits. La verificación es SIEMPRE aquí, nunca en el cliente: la secret
# key vive solo en la variable de entorno de esta Lambda.
CAPTCHA_ACTIONS = ("signup", "login", "forgot", "resend")
CAPTCHA_PASS_TTL_S = 300          # pase válido ~5 minutos
CAPTCHA_TOKEN_MAX_AGE_S = 330     # token Turnstile: 300 s, un solo uso
CAPTCHA_RL_IP_MAX = 30            # verificaciones/minuto por IP
_SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"


def _captcha_secret():
    return (os.environ.get("TURNSTILE_SECRET") or "").strip()



def _captcha_hostnames():
    raw = os.environ.get(
        "TURNSTILE_HOSTNAMES",
        "drex.glamworksapps.workers.dev,"
        "floreseternasoporte-creator.github.io,localhost")
    return set(h.strip().lower() for h in raw.split(",") if h.strip())


def _pass_key():
    own = (os.environ.get("CAPTCHA_PASS_SECRET") or "").strip()
    if own:
        return own.encode("utf-8")
    # Derivado del secret de Cloudflare: funciona sin configurar nada más,
    # pero lo recomendado es un CAPTCHA_PASS_SECRET propio.
    return hashlib.sha256(
        ("drex-captcha-pass:" + _captcha_secret()).encode("utf-8")).digest()


def _b64u(raw):
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _b64u_decode(s):
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def issue_captcha_pass(captcha_action):
    """Pase corto firmado (HMAC-SHA256), ligado a la acción, ~5 min."""
    now = _now_s()
    payload = {"a": captcha_action, "iat": now,
               "exp": now + CAPTCHA_PASS_TTL_S,
               "jti": secrets.token_hex(8)}
    body = _b64u(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    sig = _b64u(hmac.new(_pass_key(), body.encode("ascii"),
                         hashlib.sha256).digest())
    return body + "." + sig


def verify_captcha_pass(pass_token, captcha_action):
    """True si el pase es nuestro, de esta acción y no caducó.
    Lo usará el presignup trigger cuando se cierre el registro del todo;
    hoy lo expone captcha_pass_check y lo cubren los tests."""
    try:
        body, sig = str(pass_token or "").split(".", 1)
        expected = _b64u(hmac.new(_pass_key(), body.encode("ascii"),
                                  hashlib.sha256).digest())
        if not hmac.compare_digest(sig, expected):
            return False
        payload = json.loads(_b64u_decode(body).decode("utf-8"))
        if payload.get("a") != captcha_action:
            return False
        return int(payload.get("exp") or 0) >= _now_s()
    except Exception:
        return False


def _siteverify(token, remote_ip):
    """POST a Cloudflare siteverify. Inyectable en tests vía _test."""
    fn = _test.get("siteverify")
    if fn:
        return fn(token, remote_ip)
    data = urllib.parse.urlencode({
        "secret": _captcha_secret(), "response": token,
        "remoteip": remote_ip or ""}).encode("utf-8")
    req = urllib.request.Request(_SITEVERIFY_URL, data=data, method="POST")
    req.add_header("Content-Type", "application/x-www-form-urlencoded")
    with urllib.request.urlopen(req, timeout=4) as resp:
        return json.loads(resp.read().decode("utf-8"))


def action_captcha_verify(body, remote_ip):
    """Verifica un token Turnstile y emite el pase.
    Sin TURNSTILE_SECRET: desactivado, la app sigue como hoy.
    Cloudflare caído: 503 retryable (el cliente decide por superficie:
    registro/recuperar/reenviar reintentan; login no bloquea al dueño).
    Fallo / acción distinta / token reusado o caducado: 403.
    Turnstile no devuelve score: pasa o no pasa.
    """
    if not _captcha_secret():
        return {"enabled": False, "ok": True}
    captcha_action = str(body.get("captchaAction") or "")
    if captcha_action not in CAPTCHA_ACTIONS:
        raise HttpError(400, "bad_captcha_action")
    token = str(body.get("token") or "")
    if not token or len(token) > 4096:
        raise HttpError(400, "bad_captcha_token")
    try:
        verdict = _siteverify(token, remote_ip)
    except Exception:
        raise HttpError(503, "captcha_unavailable")
    if not isinstance(verdict, dict):
        raise HttpError(503, "captcha_unavailable")
    errors = verdict.get("error-codes") or []
    if not verdict.get("success"):
        if "timeout-or-duplicate" in errors:
            raise HttpError(403, "captcha_reused_or_expired")
        if "internal-error" in errors:
            raise HttpError(503, "captcha_unavailable")
        raise HttpError(403, "captcha_failed")
    verdict_action = str(verdict.get("action") or "")
    if verdict_action and verdict_action != captcha_action:
        raise HttpError(403, "captcha_action_mismatch")
    verdict_cdata = str(verdict.get("cdata") or "")
    if verdict_cdata and verdict_cdata != "drex-" + captcha_action:
        raise HttpError(403, "captcha_action_mismatch")
    hostname = str(verdict.get("hostname") or "").lower()
    if hostname and hostname not in _captcha_hostnames():
        raise HttpError(403, "captcha_hostname")
    ts_raw = str(verdict.get("challenge_ts") or "")
    if ts_raw:
        try:
            ts = datetime.fromisoformat(
                ts_raw.replace("Z", "+00:00")).timestamp()
            age = _now_s() - ts
            if age > CAPTCHA_TOKEN_MAX_AGE_S or age < -60:
                raise HttpError(403, "captcha_reused_or_expired")
        except HttpError:
            raise
        except Exception:
            pass  # fecha ilegible: manda el veredicto de Cloudflare
    print("captcha action=%s ok" % captcha_action)
    return {"enabled": True, "ok": True,
            "pass": issue_captcha_pass(captcha_action),
            "expiresIn": CAPTCHA_PASS_TTL_S}


def action_captcha_pass_check(body):
    if not _captcha_secret():
        return {"enabled": False, "ok": True}
    captcha_action = str(body.get("captchaAction") or "")
    if captcha_action not in CAPTCHA_ACTIONS:
        raise HttpError(400, "bad_captcha_action")
    ok = verify_captcha_pass(body.get("pass"), captcha_action)
    if not ok:
        raise HttpError(403, "captcha_pass_invalid")
    return {"enabled": True, "ok": True}


# ---------------------------------------------------------------- handler --
_ACTIONS = ("integrity_check", "trends", "search_suggest", "insights_me",
            "captcha_verify", "captcha_pass_check")
_CAPTCHA_ACTIONS_SET = ("captcha_verify", "captcha_pass_check")


def lambda_handler(event, context):
    origin = _origin(event)
    method = ((event.get("requestContext") or {}).get("http") or {}).get("method") \
        or event.get("httpMethod") or "POST"
    if method == "OPTIONS":
        return _resp(204, {}, origin)
    if method != "POST":
        return _resp(405, {"error": "method_not_allowed"}, origin)
    try:
        body = _parse_body(event)
        action = str(body.get("action") or "")
        if action not in _ACTIONS:
            return _resp(400, {"error": "bad_action"}, origin)
        if action in _CAPTCHA_ACTIONS_SET:
            # Pre-login: sin accessToken. Rate limit por IP propio, más
            # estricto que el general porque es una puerta pública.
            if _rate_limited("pycore-captcha-ip", _client_ip(event),
                             CAPTCHA_RL_IP_MAX):
                return _resp(429, {"error": "rate_limited"}, origin)
            if action == "captcha_verify":
                result = action_captcha_verify(body, _client_ip(event))
            else:
                result = action_captcha_pass_check(body)
            return _resp(200, result, origin)
        token = body.get("accessToken") or ""
        if not token:
            for k, v in (event.get("headers") or {}).items():
                if str(k).lower() == "authorization" and str(v).lower().startswith("bearer "):
                    token = str(v)[7:].strip()
        uid = verify_token(token)
        if _rate_limited("pycore-ip", _client_ip(event), RL_IP_MAX):
            return _resp(429, {"error": "rate_limited"}, origin)
        if _rate_limited("pycore-" + action, uid, RL_USER[action]):
            return _resp(429, {"error": "rate_limited"}, origin)
        if action == "integrity_check":
            result = action_integrity(uid, body)
        elif action == "trends":
            result = action_trends(body)
        elif action == "search_suggest":
            result = action_search_suggest(uid, body)
        else:
            result = action_insights(uid)
        return _resp(200, result, origin)
    except HttpError as e:
        return _resp(e.status, {"error": e.code}, origin)
    except Exception:
        return _resp(500, {"error": "internal_error"}, origin)
