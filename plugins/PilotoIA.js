/*
 * PilotoIA — piloto automático para node-haxball-client                      v1.4
 * ------------------------------------------------------------------------------
 * Una IA juega con tu jugador en la sala en la que estés (como host o como invitado).
 * v1.4: su forma de ubicarse y de decidir (tirar, pasar, llevarla, despejar) se ajustó con datos de
 * partidos reales de Futsal x5 (posiciones y patadas de jugadores humanos, tick por tick).
 * cancha clásica, futsal, x3, x5, x7... lee los arcos, los límites y la velocidad de cada mapa.
 * Es VISIBLE a propósito: mientras está activa tu avatar pasa a ser 🤖 y se avisa en el chat
 * que está jugando un bot, así los demás saben que no sos vos.
 *
 * Comandos (los escribís vos en el chat; prefijo configurable, por defecto "#ia"):
 *   #ia on | off            activa / desactiva (también "#ia" solo)
 *   También: la tecla configurable (por defecto F8) o el botón "activarDesactivar" del plugin.
 *   Los comandos se procesan en tu cliente antes de mandarse, así que funcionan aunque la sala
 *   bloquee u oculte el chat (salas con login, muteo o scripts que esconden comandos).
 *   #ia modo normal|1v1|defensor|arquero
 *   #ia pase 0-100          probabilidad de pasarla a un compañero
 *   #ia pared 0-100         probabilidad de picarla contra la pared
 *   #ia ole 0-100           probabilidad de olear (aguantarla y gambetear sin patear)
 *   #ia estado              muestra la configuración (solo a vos)
 *
 * Los mismos valores se pueden cambiar en las variables del plugin.
 * En los mensajes de gol y de victoria se pueden usar: {jugador} {nuestros} {ellos} {rojo} {azul}
 */
module.exports = function(API){
  const { VariableType, AllowFlags, Utils, Plugin } = API;

  Object.setPrototypeOf(this, Plugin.prototype);
  Plugin.call(this, "PilotoIA", true, {
    version: "1.4",
    author: "@prodsvnto",
    description: `Una IA juega por vos ("#ia on" / "#ia off") en cualquier sala. Modos normal/1v1/defensor/arquero, pases, paredes y olé configurables. Mientras juega, tu avatar es 🤖 y se avisa en el chat que es un bot.`,
    allowFlags: AllowFlags.CreateRoom | AllowFlags.JoinRoom
  });

  this.defineVariable({ name: "comando", description: "Prefijo del comando de chat.", type: VariableType.String, value: "#ia" });
  this.defineVariable({ name: "tecla", description: "Tecla para activar/desactivar la IA (ej.: F8, F9, Insert). Vacío = sin tecla.", type: VariableType.String, value: "F8" });
  this.defineVariable({ name: "activarDesactivar", description: "Activa o desactiva la IA.", type: VariableType.Void, value: function(){ toggle(); } });
  this.defineVariable({ name: "modo", description: "normal = juega en toda la cancha · 1v1 = para mano a mano: marca de frente al rival y le tapa el tiro · defensor = no pasa de mitad de cancha y prioriza despejar · arquero = se queda en el arco y sale solo si la pelota está cerca.", type: VariableType.String, value: "normal" });
  this.defineVariable({ name: "probPase", description: "Probabilidad (%) de buscar un pase a un compañero al recuperar la pelota.", type: VariableType.Integer, value: 25, range: { min: 0, max: 100, step: 1 } });
  this.defineVariable({ name: "probPared", description: "Probabilidad (%) de tirar picándola contra la pared lateral.", type: VariableType.Integer, value: 10, range: { min: 0, max: 100, step: 1 } });
  this.defineVariable({ name: "probOle", description: "Probabilidad (%) de olear: aguantar la pelota y gambetear unos segundos antes de tirar (solo en modo normal).", type: VariableType.Integer, value: 10, range: { min: 0, max: 100, step: 1 } });
  this.defineVariable({ name: "mensajesChat", description: "Escribir en el chat cuando la IA mete un gol o gana un partido.", type: VariableType.Boolean, value: true });
  this.defineVariable({ name: "mensajeGol", description: "Mensaje cuando la IA mete un gol.", type: VariableType.String, value: "⚽ ¡GOOOL! 🤖" });
  this.defineVariable({ name: "mensajeVictoria", description: "Mensaje cuando el equipo de la IA gana el partido.", type: VariableType.String, value: "🏆 ¡Ganamos {nuestros} a {ellos}! 🤖" });

  const that = this, BOT_AVATAR = "🤖", REMIND_MS = 90000, MODOS = ["normal", "1v1", "defensor", "arquero"];

  // ===================== CEREBRO DE LA IA (v2: aprendido de partidos reales) =====================
  // createBrain(getCfg) -> { decide(state, myId) -> {x,y,kick,...} | null, notifyKick() }
  // getCfg() -> { modo: "normal"|"1v1"|"defensor"|"arquero", pase: 0-100, pared: 0-100, ole: 0-100 }
  function createBrain(getCfg){
    getCfg = getCfg || function(){ return {}; };
    // Formación aprendida de partidos de Futsal x5: para cada zona de la pelota (6 franjas a lo largo × 3 a lo ancho)
    // y posesión (0 nuestra, 1 rival, 2 suelta), 4 lugares (avance, lateral) relativos a la pelota, normalizados.
    var FORM = {"3,1,0":[-0.299,0.037,0.006,0.418,-0.003,-0.395,0.187,0.015],"2,1,0":[-0.198,0.023,0.111,0.429,0.092,-0.444,0.27,-0.106],"3,0,0":[-0.354,0.473,-0.028,0.696,0.057,0.04,0.144,0.41],"3,2,0":[-0.312,-0.559,-0.135,-0.215,0.024,-0.696,0.193,-0.125],"4,1,0":[-0.393,-0.104,-0.156,0.294,0.004,-0.328,0.127,0.217],"1,1,0":[-0.038,-0.111,0.128,0.428,0.239,-0.408,0.341,0.114],"2,0,0":[-0.257,0.367,-0.005,0.723,0.13,0.059,0.239,0.424],"2,2,0":[-0.227,-0.418,0.195,-0.074,-0.016,-0.729,0.213,-0.51],"4,0,0":[-0.417,0.464,-0.001,0.691,0.087,0.067,-0.076,0.327],"4,2,0":[-0.378,-0.553,-0.198,-0.22,-0.006,-0.678,0.147,-0.103],"5,1,0":[-0.587,0.06,-0.098,0.248,-0.094,-0.431,-0.185,-0.128],"0,1,0":[0.11,-0.262,0.161,0.301,0.422,-0.207,0.396,0.138],"1,0,0":[-0.159,0.567,0.185,0.633,0.191,0.044,0.21,0.306],"1,2,0":[0.015,-0.276,0.256,-0.084,-0.067,-0.678,0.266,-0.564],"5,0,0":[-0.622,0.508,-0.152,0.603,-0.184,0.094,-0.124,0.339],"5,2,0":[-0.589,-0.488,-0.14,-0.069,-0.16,-0.593,-0.18,-0.339],"0,0,0":[0.018,0.571,0.31,0.605,0.176,0.038,0.295,0.295],"0,2,0":[0.011,-0.538,0.125,-0.035,0.22,-0.473,0.411,-0.25],"3,1,1":[-0.294,-0.09,-0.423,0.136,-0.101,-0.285,-0.143,0.305],"2,1,1":[0.032,-0.004,-0.37,0.013,-0.138,-0.281,-0.133,0.254],"3,0,1":[-0.461,0.375,-0.213,0.636,-0.182,0.112,0.043,0.507],"3,2,1":[-0.412,-0.504,-0.242,-0.174,-0.039,-0.649,0.057,-0.148],"4,1,1":[-0.284,-0.037,-0.598,0.08,-0.208,-0.299,-0.239,0.344],"1,1,1":[0.193,0.021,-0.253,-0.007,-0.052,-0.297,-0.084,0.297],"2,0,1":[-0.325,0.329,-0.182,0.601,0.073,0.136,0.082,0.562],"2,2,1":[0.17,-0.38,-0.343,-0.431,-0.047,-0.664,-0.106,-0.107],"4,0,1":[-0.085,0.409,-0.547,0.429,-0.253,0.069,-0.199,0.648],"4,2,1":[-0.482,-0.499,-0.328,-0.143,-0.124,-0.606,-0.068,-0.125],"5,1,1":[-0.323,-0.013,-0.697,0.036,-0.295,-0.319,-0.274,0.315],"0,1,1":[0.38,0.116,-0.081,-0.128,0.182,-0.003,-0.031,0.273],"1,0,1":[-0.172,0.163,-0.236,0.497,0.173,0.253,0.052,0.632],"1,2,1":[0.194,-0.292,-0.238,-0.489,0.042,-0.64,-0.128,-0.157],"5,0,1":[-0.291,0.294,-0.694,0.395,-0.194,0.033,-0.163,0.53],"5,2,1":[-0.286,-0.33,-0.644,-0.436,-0.212,-0.583,-0.2,-0.057],"0,0,1":[0.105,0.082,0.017,0.449,0.305,0.434,0.025,0.634],"0,2,1":[0.358,-0.388,-0.005,-0.638,0.061,-0.419,0.085,-0.104],"3,1,2":[-0.348,-0.109,-0.24,0.213,-0.024,-0.299,0.073,0.306],"2,1,2":[-0.247,-0.088,-0.13,0.315,0.079,-0.356,0.169,0.154],"3,0,2":[-0.404,0.441,-0.085,0.737,-0.08,0.132,0.091,0.493],"3,2,2":[-0.374,-0.508,-0.205,-0.139,-0.038,-0.73,0.108,-0.322],"4,1,2":[-0.406,-0.132,-0.317,0.186,-0.07,-0.29,-0.03,0.311],"1,1,2":[-0.086,-0.312,-0.108,0.229,0.23,-0.193,0.228,0.23],"2,0,2":[-0.261,0.337,-0.098,0.704,0.134,0.137,0.158,0.575],"2,2,2":[-0.282,-0.377,0.11,-0.122,-0.124,-0.686,0.167,-0.571],"4,0,2":[-0.499,0.403,-0.227,0.544,-0.144,0.113,0.001,0.643],"4,2,2":[-0.43,-0.571,-0.307,-0.276,-0.07,-0.693,-0.04,-0.136],"5,1,2":[-0.656,0.006,-0.276,-0.031,-0.286,-0.349,-0.243,0.328],"0,1,2":[0.246,-0.306,0.068,0.048,0.453,0.026,0.199,0.354],"1,0,2":[-0.184,0.448,0.037,0.716,0.176,0.13,0.258,0.461],"1,2,2":[-0.173,-0.333,0.198,-0.132,-0.02,-0.694,0.254,-0.533],"5,0,2":[-0.685,0.462,-0.289,0.422,-0.256,0.104,-0.173,0.653],"5,2,2":[-0.672,-0.466,-0.254,-0.402,-0.243,-0.679,-0.256,-0.1],"0,0,2":[0.06,0.428,0.138,0.675,0.24,0.11,0.422,0.453],"0,2,2":[0.016,-0.623,0.162,-0.13,0.279,-0.587,0.396,-0.299]};

    var FU = 6, FV = 3;
    var vmax = 2.4, kickCooldown = 0, lastKick = false, lastBallSpeed = 0, prevTeam = 0, kickHeld = 0;
    var stuck = 0, stuckSide = 1, hist = [], retreat = 0, poss = null, lostTicks = 0, geomFor = null, geom = null;
    var rnd = Math.random, kickSpeed = 5, DAMP = 0.96, heldDir = -1, heldTicks = 0, prevIn = { x: 0, y: 0 }, cruise = -1;
    var action = null, actionTicks = 0, mySlot = -1, slotT = null;
    function len(x, y){ return Math.sqrt(x*x+y*y); }
    function clamp(v, a, b){ return v<a ? a : v>b ? b : v; }

    // ---- geometría de la cancha, leída del mapa ----
    function readGeometry(st, ball){
      var g = { goals: { 1: null, 2: null }, W: st.width || 400, H: st.height || 200 };
      (st.goals || []).forEach(function(go){
        var t = go.team && go.team.id;
        if ((t===1 || t===2) && !g.goals[t]) g.goals[t] = { x: (go.p0.x+go.p1.x)/2, y: (go.p0.y+go.p1.y)/2, p0: { x: go.p0.x, y: go.p0.y }, p1: { x: go.p1.x, y: go.p1.y } };
      });
      var bm = ball.cGroup || 1, top = -Infinity, bot = Infinity;
      (st.planes || []).forEach(function(p){
        if (!(p.cMask & bm)) return;
        if (Math.abs(p.normal.x) < 0.01){ if (p.normal.y > 0) top = Math.max(top, p.dist); else bot = Math.min(bot, -p.dist); }
      });
      var segTop = null, segBot = null;
      (st.segments || []).forEach(function(s){
        if (!(s.cMask & bm) || !s.v0 || !s.v1) return;
        var a = s.v0.pos, b = s.v1.pos;
        if (Math.abs(a.y-b.y) > 1 || Math.abs(a.x-b.x) < 80) return;
        var L = Math.abs(a.x-b.x);
        if (a.y < 0){ if (!segTop || L > segTop.L) segTop = { y: a.y, L: L }; }
        else if (a.y > 0){ if (!segBot || L > segBot.L) segBot = { y: a.y, L: L }; }
      });
      if (segTop) top = Math.max(top, segTop.y);
      if (segBot) bot = Math.min(bot, segBot.y);
      var H = Math.min(isFinite(top) ? -top : g.H, isFinite(bot) ? bot : g.H);
      if (!(H > 30)) H = g.H;
      var gx = 0; [1, 2].forEach(function(t){ if (g.goals[t]) gx = Math.max(gx, Math.abs(g.goals[t].x)); });
      g.Wb = gx > 50 ? gx : g.W; g.Hb = H;
      return g;
    }
    function goalsOf(teamId){
      var own = geom.goals[teamId], opp = geom.goals[3-teamId], W = geom.Wb;
      if (!own) own = { x: teamId===1 ? -W : W, y: 0 };
      if (!opp) opp = { x: teamId===1 ? W : -W, y: 0 };
      if (!own.p0){ own.p0 = { x: own.x, y: -40 }; own.p1 = { x: own.x, y: 40 }; }
      if (!opp.p0){ opp.p0 = { x: opp.x, y: -40 }; opp.p1 = { x: opp.x, y: 40 }; }
      return { own: own, opp: opp };
    }
    function predict(ball, n){
      var W = geom.Wb, H = geom.Hb - ball.radius, px = ball.pos.x, py = ball.pos.y, vx = ball.speed.x, vy = ball.speed.y, d = ball.damping || 0.99, pts = [];
      for (var k=0;k<n;k++){
        pts.push({ x: px, y: py });
        px += vx; py += vy; vx *= d; vy *= d;
        if (py > H){ py = 2*H-py; vy = -vy*0.5; } else if (py < -H){ py = -2*H-py; vy = -vy*0.5; }
        if (px > W+30){ px = W+30; vx = 0; } else if (px < -W-30){ px = -W-30; vx = 0; }
      }
      return pts;
    }
    function interceptTime(disc, pts, reach){
      for (var k=0;k<pts.length;k++){
        if (len(pts[k].x-disc.pos.x, pts[k].y-disc.pos.y) - reach <= vmax*k*0.85 + 2) return k;
      }
      return pts.length;
    }

    function decide(state, myId){
      var gs = state.gameState, players = state.players || [], me = null;
      for (var i=0;i<players.length;i++) if (players[i].id===myId){ me = players[i]; break; }
      if (!gs || !me || !me.disc || !me.team || me.team.id===0) return null;
      var ball = gs.physicsState.discs[0];
      if (!ball || !isFinite(ball.pos.x) || !isFinite(ball.pos.y)) return { x: 0, y: 0, kick: false };
      if (geomFor!==state.stadium){ geomFor = state.stadium; geom = readGeometry(state.stadium, ball); hist = []; }
      var cfg = getCfg() || {}, modo = cfg.modo || "normal";
      var teamId = me.team.id;
      if (teamId!==prevTeam){ prevTeam = teamId; kickCooldown = 0; poss = null; action = null; mySlot = -1; }
      var Wb = geom.Wb, Hb = geom.Hb, md = me.disc, r = md.radius, rb = ball.radius, reach = r + rb;
      var G = goalsOf(teamId), O = G.own, T = G.opp, pos = md.pos, vel = md.speed;
      var fwdx = T.x-O.x, fwdy = T.y-O.y, fwl = len(fwdx, fwdy) || 1; fwdx /= fwl; fwdy /= fwl;
      var sgn = fwdx >= 0 ? 1 : -1;
      var B = ball.pos;

      // velocidad máxima de esta sala: se mide corriendo libre (los choques no cuentan)
      var mySpeed = len(vel.x, vel.y), alone = true;
      players.forEach(function(p){ if (p.id!==myId && p.disc && len(p.disc.pos.x-pos.x, p.disc.pos.y-pos.y) < 60) alone = false; });
      if (len(B.x-pos.x, B.y-pos.y) < 50) alone = false;
      if (alone && heldTicks > 45 && (prevIn.x || prevIn.y)) vmax = clamp(Math.max(vmax*0.999, mySpeed), 1.2, 6);

      var bs = len(ball.speed.x, ball.speed.y), gapNow = len(B.x-pos.x, B.y-pos.y) - reach;
      if (lastKick && bs > lastBallSpeed + 1.5 && gapNow < 12){ kickCooldown = 5; kickSpeed = kickSpeed*0.7 + bs*0.3; }
      lastBallSpeed = bs;
      if (kickCooldown > 0) kickCooldown--;

      // ---- quién llega antes, quién la tiene ----
      var HZ = 240, pts = predict(ball, HZ), myT = interceptTime(md, pts, reach);
      var mates = [], opps = [], mateBest = 1e9, mateBestId = -1, oppBest = 1e9, owner = null, ownerGap = 1e9;
      players.forEach(function(p){
        if (!p.disc || !p.team || p.team.id===0) return;
        var g = len(p.disc.pos.x-B.x, p.disc.pos.y-B.y) - p.disc.radius - rb;
        if (g < ownerGap){ ownerGap = g; owner = p; }
        if (p.id===myId) return;
        var t = interceptTime(p.disc, pts, p.disc.radius + rb);
        if (p.team.id===teamId){ mates.push({ id: p.id, d: p.disc, t: t }); if (t < mateBest || (t===mateBest && p.id < mateBestId)){ mateBest = t; mateBestId = p.id; } }
        else { opps.push(p.disc); oppBest = Math.min(oppBest, t); }
      });
      var possState = ownerGap > 12 ? 2 : (owner.team.id===teamId ? 0 : 1);
      var I = pts[Math.min(myT, pts.length-1)];
      var ownDist = len(I.x-O.x, I.y-O.y), danger = ownDist < Wb*0.45;
      var ballProg = (B.x-O.x)*fwdx + (B.y-O.y)*fwdy;
      // ¿la pelota, tal como va, entra en nuestro arco?
      var threat = null, ogx0 = O.p1.x-O.p0.x, ogy0 = O.p1.y-O.p0.y, ogl0 = len(ogx0, ogy0) || 1;
      for (var kq=1; kq<HZ; kq+=2){
        var pq = pts[kq], prq = (pq.x-O.x)*fwdx + (pq.y-O.y)*fwdy;
        if (prq <= rb){ var latq = Math.abs(((pq.x-O.x)*ogx0 + (pq.y-O.y)*ogy0)/ogl0); if (latq < ogl0/2 + rb + 4) threat = { k: kq, x: pq.x, y: pq.y }; break; }
      }
      var nearOpp = 1e9, nearOppDisc = null;
      opps.forEach(function(o){ var d = len(o.pos.x-B.x, o.pos.y-B.y) - o.radius - rb; if (d < nearOpp){ nearOpp = d; nearOppDisc = o; } });
      var amFirst = myT < mateBest || (myT===mateBest && myId < mateBestId);
      if (myT >= HZ && mateBest >= HZ){
        // nadie la alcanza pronto: va el más cercano al lugar donde la pelota va a frenar
        var E = pts[HZ-1], myE = len(E.x-pos.x, E.y-pos.y), bestE = 1e9, bestEId = 1e9;
        players.forEach(function(p){ if (p.id!==myId && p.disc && p.team && p.team.id===teamId){ var e = len(E.x-p.disc.pos.x, E.y-p.disc.pos.y); if (e < bestE || (e===bestE && p.id < bestEId)){ bestE = e; bestEId = p.id; } } });
        amFirst = myE < bestE || (myE===bestE && myId < bestEId);
      }

      // ---- utilidades de tiro y pase ----
      function travelTicks(d){
        var db = ball.damping || 0.99, x = d*(1-db)/kickSpeed;
        return x >= 0.95 ? 1e9 : Math.log(1-x)/Math.log(db);
      }
      function safeLane(ax, ay, bx, by, t0, ignoreNearGoal){
        var d = len(bx-ax, by-ay) || 1, vx = (bx-ax)/d, vy = (by-ay)/d, safe = 1e9;
        for (var j=0;j<opps.length;j++){
          var o = opps[j], ox = o.pos.x-ax, oy = o.pos.y-ay, along = clamp(ox*vx+oy*vy, 0, d);
          var perp = len(ox - vx*along, oy - vy*along) - o.radius - rb;
          safe = Math.min(safe, Math.max(0, perp)/(vmax*0.9) - (t0 + travelTicks(along) + 2));
        }
        return safe;
      }
      function aimGoal(fx, fy){
        var best = null, bestScore = -1e9;
        for (var a=0;a<7;a++){
          var f = 0.12 + a*(0.76/6), ax = T.p0.x + (T.p1.x-T.p0.x)*f, ay = T.p0.y + (T.p1.y-T.p0.y)*f;
          var sc = Math.min(safeLane(fx, fy, ax, ay, 0), 40) - Math.abs(f-0.5)*6;
          if (!(sc <= bestScore)){ bestScore = sc; best = { x: ax, y: ay, safe: isFinite(sc) ? sc : 0 }; }
        }
        return best || { x: T.x, y: T.y, safe: 0 };
      }
      function aimPass(fx, fy){
        var best = null, bestScore = -1e9;
        mates.forEach(function(mt){
          var m = mt.d, lx = m.pos.x, ly = m.pos.y, t = 0;
          for (var it=0; it<3; it++){
            t = travelTicks(len(lx-fx, ly-fy)); if (t > 200) break;
            var lead = Math.min(t, 60)*0.7;
            lx = m.pos.x + m.speed.x*lead; ly = m.pos.y + m.speed.y*lead;
          }
          lx = clamp(lx, -Wb+15, Wb-15); ly = clamp(ly, -Hb+15, Hb-15);
          var d = len(lx-fx, ly-fy);
          if (d < 55 || t > 150) return;
          var marked = 1e9; opps.forEach(function(o){ marked = Math.min(marked, len(o.pos.x-lx, o.pos.y-ly)); });
          var gain = ((lx-O.x)*fwdx + (ly-O.y)*fwdy) - ballProg;
          var safe = safeLane(fx, fy, lx, ly, 0);
          if (safe >= -6){
            var sc = gain*0.6 - d*0.1 + Math.min(marked, 120)*0.8 + Math.min(safe, 30);
            if (sc > bestScore){ bestScore = sc; best = { x: lx, y: ly, gain: gain, safe: safe, marked: marked, bank: false }; }
          }
          else {
            var side = ly >= fy ? 1 : -1, wy = side*(Hb - rb), my2 = 2*wy - ly;
            var kx = fx + (lx-fx)*((wy-fy)/((my2-fy)||1)), legs = len(kx-fx, wy-fy) + len(lx-kx, ly-wy);
            if (Math.abs(kx) < Wb-20 && legs < Wb*1.2){
              var s1 = safeLane(fx, fy, kx, wy, 0), s2 = safeLane(kx, wy, lx, ly, travelTicks(len(kx-fx, wy-fy)));
              if (Math.min(s1, s2) >= 2){
                var sc2 = gain*0.6 - legs*0.12 + Math.min(marked, 120)*0.8 - 40;
                if (sc2 > bestScore){ bestScore = sc2; best = { x: lx, y: my2, gain: gain, safe: Math.min(s1, s2), marked: marked, bank: true }; }
              }
            }
          }
        });
        return best;
      }

      // ---- plan especial sorteado al ganar la pelota (pase / pared / olé), según la configuración ----
      var haveBall = gapNow < 9 && myT <= oppBest + 2;
      if (haveBall){
        lostTicks = 0;
        if (!poss){
          poss = { plan: "auto", t: 0 };
          if (modo!=="arquero" && !danger){
            if (modo!=="1v1" && mates.length && rnd()*100 < (cfg.pase||0)) poss.plan = "pase";
            else if (rnd()*100 < (cfg.pared||0)) poss.plan = "pared";
            else if ((modo==="normal" || modo==="1v1") && rnd()*100 < (cfg.ole||0)) poss.plan = "ole";
          }
        }
        poss.t++;
        if (poss.plan==="ole" && poss.t > 170) poss.plan = "auto";
        if (poss.plan==="pase" && poss.t > 90) poss.plan = "auto";
      }
      else if (poss && ++lostTicks > 25) poss = null;
      var plan = poss ? poss.plan : "auto";

      // ---- rol: el que llega primero de su equipo va a la pelota; el resto ocupa la formación ----
      var engage;
      if (modo==="arquero") engage = ownDist < Wb*0.4 && myT <= oppBest + 10 && myT <= mateBest + 4;
      else if (modo==="defensor") engage = amFirst && ballProg < fwl*0.55;
      else if (modo==="1v1") engage = true;
      else engage = amFirst;
      // apoyo cercano: si el rival tiene la pelota y soy el segundo, también presiono para cerrar
      if (!engage && modo==="normal" && possState===1 && mates.length && myT < 60 && myT <= mateBest + 25){
        var second = 0; mates.forEach(function(mt){ if (mt.t < myT || (mt.t===myT && mt.id < myId)) second++; });
        if (second===1 && ballProg < fwl*0.6) engage = "apoyo";
      }
      if (retreat > 0) engage = false;
      var blockPt = null;
      if (threat && modo!=="arquero"){
        // buscar el primer punto del camino de la pelota (antes del arco) al que llego a tiempo
        for (var kb=0; kb<threat.k; kb++){
          var pb = pts[kb], db = len(pb.x-pos.x, pb.y-pos.y) - reach;
          if (db <= vmax*kb*0.9 + 3){ blockPt = pb; break; }
        }
        if (!blockPt){ var gl2 = len(threat.x-pos.x, threat.y-pos.y); if (gl2 < 260) blockPt = { x: threat.x - fwdx*(r+4), y: threat.y }; }
        if (blockPt) engage = "bloqueo";
      }

      var tx, ty, sprint = false, wantKick = false, kickDir = null, kickTol = 0.9, act = "mover";

      if (engage==="bloqueo"){
        tx = blockPt.x; ty = blockPt.y; sprint = true; act = "bloqueo";
        // si la toco, sacarla hacia un costado y adelante
        var bcx = fwdx + (B.y >= 0 ? 0.6 : -0.6)*(-fwdy)*0, bcy = fwdy + (B.y >= 0 ? 0.7 : -0.7); var bcl = len(bcx, bcy) || 1;
        kickDir = { x: bcx/bcl, y: bcy/bcl }; kickTol = 0.0; wantKick = true;
      }
      else if (!engage){
        if (modo==="arquero"){
          var gy0 = Math.min(O.p0.y, O.p1.y), gy1 = Math.max(O.p0.y, O.p1.y), cross = B.y;
          for (var k=0;k<pts.length;k++){ if ((pts[k].x-O.x)*fwdx + (pts[k].y-O.y)*fwdy < r*2){ cross = pts[k].y; break; } }
          tx = O.x + fwdx*(r+10); ty = clamp(cross*0.85 + B.y*0.15, gy0 + r*0.6, gy1 - r*0.6);
          sprint = Math.abs(ty-pos.y) > 25;
          act = "arco";
        }
        else {
          var S = slotTarget();
          tx = S.x; ty = S.y; act = "formación";
          if (modo==="defensor"){ var p2 = (tx-O.x)*fwdx + (ty-O.y)*fwdy; if (p2 > fwl*0.45){ tx -= fwdx*(p2-fwl*0.45); ty -= fwdy*(p2-fwl*0.45); } }
          sprint = len(tx-pos.x, ty-pos.y) > 160;
        }
      }
      else if ((possState===1 && oppBest + 3 < myT) || engage==="apoyo"){
        // ---- presión: el rival tiene la pelota ----
        act = "presión";
        var ogx = B.x-O.x, ogy = B.y-O.y, ogl = len(ogx, ogy) || 1;
        var gsd = engage==="apoyo" ? reach + 70 : reach + 16;       // a qué distancia pararse, del lado de nuestro arco
        tx = B.x - ogx/ogl*gsd; ty = B.y - ogy/ogl*gsd;
        if (engage==="apoyo" && nearOppDisc){ tx = tx*0.6 + (B.x + (O.x-B.x)*0.25)*0.4; ty = ty*0.6 + (B.y + (O.y-B.y)*0.25)*0.4; }
        sprint = len(tx-pos.x, ty-pos.y) > 30;
        // se le escapa la pelota o viene hacia mí: ir a quitarla
        var carrierGap = owner && owner.team.id!==teamId ? ownerGap : 99;
        var toward = bs > 0.8 && (ball.speed.x*(pos.x-B.x) + ball.speed.y*(pos.y-B.y)) > 0;
        if (engage!=="apoyo" && (carrierGap > 7 || toward || gapNow <= carrierGap + 3)){ tx = I.x; ty = I.y; sprint = true; act = "quite"; }
        // si la toco, sacarla hacia adelante y lejos del rival
        var ax1 = fwdx*1.0, ay1 = fwdy*1.0;
        if (nearOppDisc){ var ex = B.x-nearOppDisc.pos.x, ey = B.y-nearOppDisc.pos.y, el = len(ex, ey) || 1; ax1 += ex/el*0.8; ay1 += ey/el*0.8; }
        var al1 = len(ax1, ay1) || 1; kickDir = { x: ax1/al1, y: ay1/al1 }; kickTol = 0.3; wantKick = true;
      }
      else {
        // ---- con la pelota (o yendo a buscarla primero): elegir la mejor jugada ----
        var receiving = bs > 2.6 && gapNow > 18 && (ball.speed.x*(pos.x-B.x) + ball.speed.y*(pos.y-B.y)) > -bs*20;
        var bx0 = (gapNow < 40) ? B.x : I.x, by0 = (gapNow < 40) ? B.y : I.y;
        var aprx = bx0-pos.x, apry = by0-pos.y, aprl = len(aprx, apry) || 1; aprx /= aprl; apry /= aprl;
        function alignBonus(dx, dy){ var l = len(dx, dy) || 1, c = (dx*aprx + dy*apry)/l; return c > 0.9 ? 0.12 : c > 0.6 ? 0.05 : c < 0 ? -0.15 : 0; }
        var opts = [];
        var goalD = len(T.x-bx0, T.y-by0), shot = aimGoal(bx0, by0);
        var vShot = goalD < 300 ? 1.0 : goalD < 650 ? 0.85 : goalD < 850 ? 0.55 : goalD < fwl*0.6 ? 0.25 : 0.05;
        // si el arquero podría llegar, el tiro vale menos, pero cerca del arco se tira igual (al lado más libre)
        if (shot.safe < 0) vShot *= goalD < 380 ? 0.85 : 0.5 + 0.4*clamp((shot.safe+40)/40, 0, 1);
        // precisión del tiro: el error permitido es el que todavía mete la pelota lejos del arquero
        var goalHalf = len(T.p1.x-T.p0.x, T.p1.y-T.p0.y)/2, errAng = Math.max(0.06, Math.atan((goalHalf*0.6)/Math.max(goalD, 1)));
        opts.push({ n: "tiro", v: vShot + alignBonus(shot.x-bx0, shot.y-by0), x: shot.x, y: shot.y, tol: Math.cos(errAng) });
        // tiro "ya": si la pelota, pateada ahora mismo, entra al arco lejos del arquero, patear sin acomodarse más
        if (gapNow < 5 && goalD < fwl*0.45){
          var cx0 = B.x-pos.x, cy0 = B.y-pos.y, cl0 = len(cx0, cy0) || 1; cx0 /= cl0; cy0 /= cl0;
          var gnx = T.x - B.x, along0 = cx0*fwdx + cy0*fwdy;
          if (along0 > 0.3){
            // punto donde cruza la línea del arco rival
            var tHit = ((T.x-B.x)*fwdx + (T.y-B.y)*fwdy)/along0, hx0 = B.x + cx0*tHit, hy0 = B.y + cy0*tHit;
            var gpx = T.p1.x-T.p0.x, gpy = T.p1.y-T.p0.y, gpl = len(gpx, gpy) || 1;
            var offc = Math.abs(((hx0-T.x)*gpx + (hy0-T.y)*gpy)/gpl);           // distancia al centro del arco a lo largo de la línea
            if (offc < gpl/2 - rb - 4){
              var sNow = safeLane(B.x, B.y, hx0, hy0, 0);
              if (sNow > -20 || goalD < 260) opts.push({ n: "tiro", v: (goalD < 380 ? 1.25 : goalD < 650 ? 0.95 : 0.6) + clamp(sNow, -12, 20)/100, x: hx0, y: hy0, tol: 0.0, now: true });
            }
          }
        }
        if (modo!=="1v1" && mates.length){
          var ps = aimPass(bx0, by0);
          if (ps){
            var vPass = 0.58 + clamp(ps.gain/700, -0.25, 0.3) + (ps.safe > 10 ? 0.08 : 0) + (ps.marked > 80 ? 0.07 : 0) - (ps.bank ? 0.1 : 0);
            if (nearOpp < 45) vPass += 0.12;                               // presionado: soltarla
            opts.push({ n: "pase", v: vPass + alignBonus(ps.x-bx0, ps.y-by0), x: ps.x, y: ps.y, tol: nearOpp < 45 ? 0.88 : 0.93, pass: true });
          }
        }
        // tiro picándola en la pared lateral cuando el camino directo está tapado (recurso típico contra defensas cerradas)
        if (shot.safe < -15 && goalD < 750 && goalD > 220){
          var wsd = by0 >= 0 ? 1 : -1, wyy = wsd*(Hb - rb), bestW = null;
          [0.3, 0.5, 0.7].forEach(function(fr){
            var gx2 = T.p0.x + (T.p1.x-T.p0.x)*fr, gy2 = T.p0.y + (T.p1.y-T.p0.y)*fr, my3 = 2*wyy - gy2;
            var kx3 = bx0 + (gx2-bx0)*((wyy-by0)/((my3-by0)||1));
            if (!isFinite(kx3) || Math.abs(kx3) > Wb-40) return;
            var s1 = safeLane(bx0, by0, kx3, wyy, 0), s2 = safeLane(kx3, wyy, gx2, gy2, travelTicks(len(kx3-bx0, wyy-by0)));
            var sm = Math.min(s1, s2); if (!bestW || sm > bestW.s) bestW = { s: sm, x: gx2, y: my3 };
          });
          if (bestW && bestW.s > -10) opts.push({ n: "tiro pared", v: 0.62 + clamp(bestW.s, -10, 20)/100 + alignBonus(bestW.x-bx0, bestW.y-by0), x: bestW.x, y: bestW.y, tol: 0.95 });
        }
        var vDrib = nearOpp > 90 ? 0.52 : nearOpp > 45 ? 0.36 : 0.12;
        // ¿un rival tapa la pelota de frente en la dirección del tiro? entonces gambetear por el costado libre
        var frontBlock = null;
        (function(){
          var fx = shot.x-bx0, fy = shot.y-by0, fl = len(fx, fy) || 1; fx /= fl; fy /= fl;
          opps.forEach(function(o){
            var ox = o.pos.x-bx0, oy = o.pos.y-by0, al = ox*fx + oy*fy, pp = ox*fy - oy*fx;
            if (al > -5 && al < 75 && Math.abs(pp) < o.radius + rb + 8 && (!frontBlock || al < frontBlock.al)) frontBlock = { al: al, pp: pp, fx: fx, fy: fy };
          });
        })();
        if (frontBlock){
          opts.forEach(function(o){ if (o.n==="tiro" && !o.now) o.v *= 0.35; });
          var sideG = frontBlock.pp > 0 ? -1 : 1, angG = sideG*1.15, cg = Math.cos(angG), sg = Math.sin(angG);
          var gxv = frontBlock.fx*cg - frontBlock.fy*sg, gyv = frontBlock.fx*sg + frontBlock.fy*cg;
          if (Math.abs(by0 + gyv*60) > Hb-15){ angG = -angG; cg = Math.cos(angG); sg = Math.sin(angG); gxv = frontBlock.fx*cg - frontBlock.fy*sg; gyv = frontBlock.fx*sg + frontBlock.fy*cg; }
          opts.push({ n: "gambeta", v: 0.66, gx: gxv, gy: gyv });
        }
        // defensor de campo más cercano (sin contar al arquero parado en su arco)
        var nearField = 1e9;
        opps.forEach(function(o){
          var gl0 = Math.abs((o.pos.x-T.x)*fwdx + (o.pos.y-T.y)*fwdy), inGoal = gl0 < 90 && len(o.pos.x-T.x, o.pos.y-T.y) < 160;
          if (!inGoal) nearField = Math.min(nearField, len(o.pos.x-bx0, o.pos.y-by0) - o.radius - rb);
        });
        if (goalD < 340) vDrib -= 0.45;                                  // frente al arco: definir
        else if (goalD < 650){
          if (nearField > 120 && shot.safe < 0 && goalD > 480) vDrib = 0.62; // nadie cerca y lejos: acercarse un poco antes de tirar
          else vDrib -= 0.32;                                            // con marca encima: patear (como los jugadores reales)
        }
        opts.push({ n: "llevar", v: vDrib });
        if (ballProg < fwl*0.35 && nearOpp < 70){
          var cx = fwdx, cy = fwdy; if (nearOppDisc){ var qx = B.x-nearOppDisc.pos.x, qy = B.y-nearOppDisc.pos.y, ql = len(qx, qy) || 1; cx += qx/ql*0.7; cy += qy/ql*0.7; }
          var cl = len(cx, cy) || 1;
          opts.push({ n: "despeje", v: 0.62 + alignBonus(cx, cy), x: bx0 + cx/cl*300, y: by0 + cy/cl*300, tol: 0.6 });
        }
        var ownThird = ballProg < fwl*0.32;
        if (ownThird){
          // cerca de nuestro arco: nada de acomodarse; despejar o pasar rápido (lo que hacen los jugadores)
          opts.forEach(function(o){ if (o.n==="llevar") o.v = nearOpp > 150 ? 0.35 : 0.1; if (o.n==="pase") o.tol = Math.min(o.tol, 0.85); });
          var dcx = fwdx, dcy = fwdy; if (nearOppDisc){ var qx2 = B.x-nearOppDisc.pos.x, qy2 = B.y-nearOppDisc.pos.y, ql2 = len(qx2, qy2) || 1; dcx += qx2/ql2*0.6; dcy += qy2/ql2*0.6; }
          var dcl = len(dcx, dcy) || 1;
          opts.push({ n: "despeje", v: nearOpp < 90 ? 0.78 : 0.5, x: bx0 + dcx/dcl*300, y: by0 + dcy/dcl*300, tol: 0.35 });
        }
        if (plan==="pase"){ opts.forEach(function(o){ if (o.n==="pase") o.v += 0.5; }); }
        if (plan==="pared" && !ownThird){ var A2 = aimGoal(bx0, by0), side = by0 >= 0 ? 1 : -1, wy = side*(Hb - rb); if (Math.abs(A2.x-bx0) > 60) opts.push({ n: "pared", v: 1.5, x: A2.x, y: 2*wy - A2.y, tol: 0.92 }); }
        if (plan==="ole"){ opts.forEach(function(o){ if (o.n==="llevar") o.v += 1.0; }); }
        // elegir, con un poco de memoria para no cambiar de idea a cada tick
        var best = opts[0];
        opts.forEach(function(o){ var v = o.v + (action && action.n===o.n ? 0.08 : 0); if (v > best.v + (action && action.n===best.n ? 0.08 : 0)) best = o; });
        if (!action || action.n!==best.n) actionTicks = 0; else actionTicks++;
        action = best; act = best.n;

        var sx, sy;
        if (best.n==="gambeta"){ sx = best.gx; sy = best.gy; }
        else if (best.n==="llevar"){
          // llevarla: hacia el arco, alejándola del rival más cercano
          sx = T.x-bx0; sy = T.y-by0; var sl0 = len(sx, sy) || 1; sx /= sl0; sy /= sl0;
          if (nearOppDisc && nearOpp < 110){ var ox = bx0-nearOppDisc.pos.x, oy = by0-nearOppDisc.pos.y, ol = len(ox, oy) || 1; sx += ox/ol*0.9; sy += oy/ol*0.9; }
          if (by0 > Hb-35 && sy > 0) sy = -0.2; else if (by0 < -Hb+35 && sy < 0) sy = 0.2;
          var sl1 = len(sx, sy) || 1; sx /= sl1; sy /= sl1;
        }
        else { sx = best.x-bx0; sy = best.y-by0; var sl2 = len(sx, sy) || 1; sx /= sl2; sy /= sl2; wantKick = true; kickTol = best.tol; }
        kickDir = { x: sx, y: sy };

        // llegar a la pelota por detrás según la dirección elegida (en curva, sin frenar)
        var tbx = bx0-pos.x, tby = by0-pos.y, tbl = len(tbx, tby) || 1, align = (tbx*sx + tby*sy)/tbl;
        var push = (best.n==="llevar" || best.n==="gambeta") ? 5 : 8;
        // ángulo de contacto real (jugador→pelota) respecto de la dirección elegida
        var cdx = B.x-pos.x, cdy = B.y-pos.y, cdl = len(cdx, cdy) || 1, contact = (cdx*sx + cdy*sy)/cdl;
        if (wantKick && gapNow < 25 && contact < kickTol && contact > 0.2){
          // casi alineado pero no lo suficiente: correrse al punto exacto detrás de la pelota (paso corto, sin empujarla)
          // con la pelota en movimiento, apuntar a donde va a estar en unos ticks
          var bpx = B.x + ball.speed.x*8, bpy = B.y + ball.speed.y*8;
          tx = bpx - sx*(reach + 8); ty = bpy - sy*(reach + 8); sprint = false;
        }
        else if (contact < 0.25 && gapNow < 14){
          // del lado equivocado y pegado a la pelota: salir por el costado sin tocarla (no empujarla hacia atrás)
          var pxs = -sy, pys = sx, sds = ((pos.x-B.x)*pxs + (pos.y-B.y)*pys) >= 0 ? 1 : -1;
          tx = B.x + pxs*sds*(reach + 16) - sx*(reach*0.6); ty = B.y + pys*sds*(reach + 16) - sy*(reach*0.6); sprint = false;
        }
        else if (align > 0.85 || tbl < reach + 3){ tx = bx0 + sx*push; ty = by0 + sy*push; sprint = true; }
        else {
          var pxv = -sy, pyv = sx, sd = ((pos.x-bx0)*pxv + (pos.y-by0)*pyv) >= 0 ? 1 : -1;
          var mis = (1 - align)/2;
          var back = (reach + 4) + mis*(reach + 26), lat = mis > 0.45 ? (reach + 12)*Math.min(1, (mis-0.45)*3) : 0;
          tx = bx0 - sx*back + pxv*sd*lat; ty = by0 - sy*back + pyv*sd*lat;
          sprint = tbl > reach + 50;
        }
        if (receiving && myT < HZ){
          // pelota rápida que viene: ponerse en su camino para recibirla (después se decide qué hacer)
          var Ir = pts[Math.min(myT + 2, HZ-1)];
          tx = Ir.x; ty = Ir.y; sprint = true; act = "recibir";
        }
        // presionado y mal acomodado para la jugada elegida: tocarla igual hacia adelante (como hacen los jugadores)
        if (wantKick && nearOpp < 30 && gapNow < 6){ kickTol = Math.min(kickTol, 0.5); }
      }

      // ---- trabados ----
      hist.push({ x: B.x, y: B.y }); if (hist.length > 60) hist.shift();
      var h0 = hist[0], still = hist.length >= 60 && len(B.x-h0.x, B.y-h0.y) < 18;
      if (still && gapNow < 16) stuck++; else stuck = Math.max(0, stuck-3);
      if (stuck > 60){ stuck = 0; stuckSide = -stuckSide; retreat = 45; hist = []; }
      if (retreat > 0) retreat--;
      if (stuck > 25 && retreat===0 && engage){ tx = B.x; ty = B.y; sprint = true; wantKick = true; kickTol = -0.2; }

      tx = clamp(tx, -Wb-20, Wb+20); ty = clamp(ty, -Hb-20, Hb+20);

      // ---- movimiento: rumbo sostenido en carrera; control fino cerca ----
      var acc = vmax*(1-DAMP)/DAMP, dx = tx-pos.x, dy = ty-pos.y, dl = len(dx, dy);
      var vt = sprint ? vmax : Math.min(vmax, Math.sqrt(2*acc*1.6*Math.max(0, dl-1)));
      if (plan==="ole" && act==="llevar") vt = Math.min(vt, vmax*0.75);
      var wx = dl > 0.5 ? dx/dl*vt : 0, wy = dl > 0.5 ? dy/dl*vt : 0;
      var bestC = 1e9, mx = 0, my = 0, DIRS = [[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1],[1,-1]];
      if (dl > 55 && vt >= vmax*0.9 && (sprint || dl > 120)){
        var hx = wx + (wx-vel.x)*0.5, hy = wy + (wy-vel.y)*0.5, ang = Math.atan2(hy, hx);
        var best8 = ((Math.round(ang/(Math.PI/4)) % 8) + 8) % 8;
        if (cruise >= 0){
          var ca = Math.atan2(DIRS[cruise][1], DIRS[cruise][0]), dif = Math.abs(Math.atan2(Math.sin(ang-ca), Math.cos(ang-ca)));
          if (dif < Math.PI/8 + 0.28) best8 = cruise;
        }
        cruise = best8; mx = DIRS[best8][0]; my = DIRS[best8][1]; bestC = -1;
      }
      else cruise = -1;
      if (bestC >= 0) for (var ix=-1; ix<=1; ix++) for (var iy=-1; iy<=1; iy++){
        var nrm = (ix && iy) ? Math.SQRT1_2 : 1;
        var nvx = (vel.x + ix*nrm*acc)*DAMP, nvy = (vel.y + iy*nrm*acc)*DAMP, cst = len(nvx-wx, nvy-wy);
        if (ix===prevIn.x && iy===prevIn.y && (ix || iy)) cst -= acc*0.35;
        if (cst < bestC){ bestC = cst; mx = ix; my = iy; }
      }
      var dirCode = (mx+1)*3 + (my+1);
      if (dirCode===heldDir) heldTicks++; else { heldDir = dirCode; heldTicks = 0; }
      prevIn = { x: mx, y: my };

      // ---- patear: la pelota está al alcance y sale para el lado elegido ----
      var bdx = B.x-pos.x, bdy = B.y-pos.y, bl = len(bdx, bdy), kick = false;
      if (kickCooldown===0 && wantKick && kickDir && bl - reach < 4){
        var dirOk = (bdx*kickDir.x + bdy*kickDir.y)/(bl||1);
        var towardOwn = (bdx*(O.x-B.x) + bdy*(O.y-B.y)) > 0 && len(O.x-B.x, O.y-B.y) < Wb*0.5 && dirOk < 0.95;
        kick = dirOk > kickTol && !towardOwn;
      }
      if (kick){ kickHeld++; if (kickHeld > 4){ kick = false; kickHeld = 0; } } else kickHeld = 0;
      if (kick && poss && poss.plan!=="auto" && poss.plan!=="ole") poss.plan = "auto";
      lastKick = kick;
      return { x: mx, y: my, kick: kick, plan: plan, act: act, engage: !!engage };

      // ---- lugar en la formación aprendida ----
      function slotTarget(){
        // quién va a la pelota en mi equipo (el que llega primero); el resto se reparte los lugares
        var all = [{ id: myId, d: md, t: myT }].concat(mates);
        var presser = all[0]; all.forEach(function(a){ if (a.t < presser.t || (a.t===presser.t && a.id < presser.id)) presser = a; });
        var off = all.filter(function(a){ return a!==presser; });
        var ub = sgn*B.x/Wb, vb = sgn*B.y/Hb, ps = possState;
        // interpolación entre celdas vecinas
        var fu = clamp((ub+1)/2*FU - 0.5, 0, FU-1), fv = clamp((vb+1)/2*FV - 0.5, 0, FV-1);
        var u0 = Math.floor(fu), v0 = Math.floor(fv), u1 = Math.min(FU-1, u0+1), v1 = Math.min(FV-1, v0+1), au = fu-u0, av = fv-v0;
        function cell(iu, iv){ return FORM[iu+","+iv+","+ps]; }
        var c00 = cell(u0, v0), c10 = cell(u1, v0), c01 = cell(u0, v1), c11 = cell(u1, v1), slots = [];
        for (var s=0;s<4;s++){
          var du = (c00[2*s]*(1-au) + c10[2*s]*au)*(1-av) + (c01[2*s]*(1-au) + c11[2*s]*au)*av;
          var dv = (c00[2*s+1]*(1-au) + c10[2*s+1]*au)*(1-av) + (c01[2*s+1]*(1-au) + c11[2*s+1]*au)*av;
          var sx2 = sgn*(ub+du)*Wb, sy2 = sgn*(vb+dv)*Hb;
          slots.push({ x: clamp(sx2, -Wb+25, Wb-25), y: clamp(sy2, -Hb+20, Hb-20) });
        }
        if (off.length <= 2){
          // equipos chicos (x2, x3): uno cubre como último hombre y el otro apoya
          var odx = B.x-O.x, ody = B.y-O.y, odl = len(odx, ody) || 1;
          var cd = clamp(odl*0.33, r*2.5, Wb*0.32);
          var cover = { x: O.x + odx/odl*cd, y: clamp(O.y + ody/odl*cd, -Hb+20, Hb-20) };
          var latSide = B.y > 0 ? -1 : 1, sup;
          if (ps===0) sup = { x: B.x + fwdx*Wb*0.22, y: clamp(B.y*0.3 + latSide*Hb*0.45, -Hb+25, Hb-25) };
          else sup = { x: B.x - odx/odl*Math.min(odl*0.45, Wb*0.45), y: clamp(B.y - ody/odl*Math.min(odl*0.45, Wb*0.45) + latSide*Hb*0.18, -Hb+25, Hb-25) };
          sup.x = clamp(sup.x, -Wb+25, Wb-25);
          slots = [cover, sup, cover, sup];
          if (off.length===0) return cover;
          if (off.length===1) return (ps===0 && ballProg > fwl*0.5 && off[0].id!==myId) ? sup : (off[0].id===myId && ps===0 && ballProg > fwl*0.5 ? sup : cover);
          var a0 = off[0].d.pos, a1 = off[1].d.pos;
          var c01 = len(a0.x-cover.x, a0.y-cover.y) + len(a1.x-sup.x, a1.y-sup.y), c10 = len(a0.x-sup.x, a0.y-sup.y) + len(a1.x-cover.x, a1.y-cover.y);
          if (mySlot===0) c01 *= off[0].id===myId ? 0.85 : 1; 
          var firstIsCover = c01 <= c10;
          var iAmFirst = off[0].id===myId;
          mySlot = (iAmFirst===firstIsCover) ? 0 : 1;
          return mySlot===0 ? cover : sup;
        }
        // último hombre: si la pelota no es nuestra, el lugar más atrasado no se aleja demasiado del arco
        // (el límite depende del tamaño real de la cancha: en canchas chicas los tiros llegan desde cualquier lado)
        {
          var lastMax = ps!==0 ? clamp(Wb*0.3, 100, 450) : clamp(Wb*0.6, 150, 650), deep = 0, dd0 = 1e9;
          for (var q0=0; q0<4; q0++){ var pq0 = (slots[q0].x-O.x)*fwdx + (slots[q0].y-O.y)*fwdy; if (pq0 < dd0){ dd0 = pq0; deep = q0; } }
          if (dd0 > lastMax){ slots[deep].x -= fwdx*(dd0-lastMax); slots[deep].y = slots[deep].y*0.5 + (O.y + (B.y-O.y)*0.3)*0.5; }
        }
        // reparto de lugares: el de menor distancia total (cada uno un lugar distinto)
        var m = Math.min(off.length, 4), bestCost = 1e18, bestAsg = null;
        var idx = [0,1,2,3];
        (function perm(k, used, asg, cost){
          if (cost >= bestCost) return;
          if (k===m){ bestCost = cost; bestAsg = asg.slice(); return; }
          for (var q=0;q<4;q++){ if (used & (1<<q)) continue;
            var pl = off[k].d.pos, c = (pl.x-slots[q].x)*(pl.x-slots[q].x) + (pl.y-slots[q].y)*(pl.y-slots[q].y);
            if (off[k].id===myId && q===mySlot) c *= 0.7;                 // seguir en mi lugar si no hay motivo claro
            asg[k] = q; perm(k+1, used | (1<<q), asg, cost + c); }
        })(0, 0, [], 0);
        var myIdx = -1; for (var z=0; z<off.length; z++) if (off[z].id===myId) myIdx = z;
        if (myIdx < 0) return { x: pos.x, y: pos.y };
        if (myIdx >= m || !bestAsg){
          // más de 4 compañeros sin pelota (canchas x6, x7): cubrir entre la pelota y el arco, abierto a un costado
          var lat = ((myIdx % 2) ? 1 : -1)*Hb*0.35;
          return { x: O.x + (B.x-O.x)*0.4, y: clamp(O.y + (B.y-O.y)*0.4 + lat, -Hb+20, Hb-20) };
        }
        mySlot = bestAsg[myIdx];
        return slots[mySlot];
      }
    }
    return { decide: decide, notifyKick: function(){ kickCooldown = 5; }, setRandom: function(f){ rnd = f; } };
  }


  var active = false, brain = null, savedAvatar = null, lastNotice = 0;
  var pending = null;      // activación esperando confirmar que la sala ve el aviso
  var origSendChat = null, patchedRoom = null, keyHandler = null;
  var lastToucher = null, score = { 1: 0, 2: 0 };

  function myPlayer(){ try { return that.room.currentPlayer || null; } catch(e){ return null; } }
  function rawChat(msg, target){
    try { if (origSendChat && patchedRoom===that.room) origSendChat.call(that.room, msg, target); else that.room.sendChat(msg, target); } catch(e){}
  }
  function chat(msg){ rawChat(msg); }
  // mensajes solo para vos (no pasan por la sala): cartelito en pantalla o consola
  function local(msg){
    try {
      if (typeof document!=="undefined" && document.body){
        var d = document.createElement("div");
        d.textContent = msg;
        d.style.cssText = "position:fixed;left:50%;top:18px;transform:translateX(-50%);z-index:99999;background:#111d;color:#fff;font:14px sans-serif;padding:8px 14px;border-radius:6px;border:1px solid #555;pointer-events:none;max-width:80vw;text-align:center";
        document.body.appendChild(d);
        setTimeout(function(){ try { d.remove(); } catch(e){} }, 4500);
        return;
      }
    } catch(e){}
    try { console.log("[PilotoIA] "+msg); } catch(e){}
  }
  function cfg(){
    var m = String(that.modo || "normal").toLowerCase();
    return { modo: MODOS.indexOf(m)>=0 ? m : "normal", pase: that.probPase|0, pared: that.probPared|0, ole: that.probOle|0 };
  }
  function notice(force){
    var now = Date.now();
    if (!force && now - lastNotice < REMIND_MS) return;
    lastNotice = now;
    chat(noticeText());
  }
  // Al activar: se avisa en el chat y se pone el avatar 🤖. La IA empieza a jugar recién cuando
  // la sala confirma que los demás ven el aviso (vuelve el mensaje o el avatar). Si la sala no deja
  // avisar de ninguna de las dos formas, no se activa.
  function setOn(on){
    var me = myPlayer();
    if (on){
      if (active || pending) return;
      savedAvatar = me ? (me.avatar || "") : "";
      var text = noticeText();
      var p = pending = { text: text };
      p.timer = setTimeout(function(){ if (pending===p) failActivation(); }, 6000);
      local("🤖 Activando la IA…");
      lastNotice = Date.now();
      try { that.room.setAvatar(BOT_AVATAR); } catch(e){}
      rawChat(text);
    }
    else {
      if (pending){ cancelPending(); local("🤖 Activación cancelada."); return; }
      if (!active) return;
      active = false; brain = null;
      try { that.room.setKeyState(0); } catch(e){}
      try { that.room.setAvatar(savedAvatar || ""); } catch(e){}
      chat(BOT_AVATAR+" Piloto automático desactivado: vuelve a jugar "+(me ? me.name : "el jugador")+".");
      local("🤖 IA desactivada.");
    }
  }
  function toggle(){ setOn(!(active || pending)); }
  function noticeText(){ var me = myPlayer(); return BOT_AVATAR+" Aviso: está jugando una IA (piloto automático) en lugar de "+(me ? me.name : "este jugador")+"."; }
  function confirmActivation(how){
    if (!pending) return;
    clearTimeout(pending.timer); pending = null;
    active = true; brain = createBrain(cfg);
    var me = myPlayer();
    local("🤖 IA activada ("+how+")."+(me && me.team && me.team.id===0 ? " Estás de espectador: juega cuando entres a un equipo." : ""));
  }
  function cancelPending(){
    if (!pending) return;
    clearTimeout(pending.timer); pending = null;
    try { that.room.setAvatar(savedAvatar || ""); } catch(e){}
  }
  function failActivation(){
    cancelPending();
    local("🤖 No se activó: esta sala no muestra tu chat ni tu avatar, así que no hay forma de avisar que juega un bot.");
  }
  function fill(tpl){
    var me = myPlayer(), t = me && me.team ? me.team.id : 1;
    return String(tpl || "").replace(/\{jugador\}/g, me ? me.name : "")
      .replace(/\{nuestros\}/g, score[t]).replace(/\{ellos\}/g, score[3-t])
      .replace(/\{rojo\}/g, score[1]).replace(/\{azul\}/g, score[2]);
  }

  // vista del estado extrapolada (compensa el ping), con la forma que espera el cerebro
  function view(){
    var r = that.room;
    try { r.extrapolate(); } catch(e){}
    var st = r.state, gs = r.gameStateExt || r.gameState;
    if (!st || !gs) return null;
    var players = (st.players || []).map(function(p){
      return { id: p.id, team: p.team, disc: p.disc ? (p.disc.ext || p.disc) : null };
    });
    return { gameState: gs, players: players, stadium: st.stadium };
  }

  // quién tocó la pelota por última vez (para saber si el gol es de la IA)
  function trackTouch(){
    var st = that.room.state, gs = that.room.gameState;
    if (!st || !gs) return;
    var b = gs.physicsState.discs[0], best = null, bd = 1e9;
    (st.players || []).forEach(function(p){
      if (!p.disc) return;
      var d = Math.hypot(p.disc.pos.x-b.pos.x, p.disc.pos.y-b.pos.y) - p.disc.radius - b.radius;
      if (d < 1.5 && d < bd){ bd = d; best = p.id; }
    });
    if (best!=null) lastToucher = best;
  }

  this.onGameTick = function(){
    if (patchedRoom!==that.room) patchChat();
    trackTouch();
    if (!active || !brain) return;
    var v = view(), me = myPlayer();
    if (!v || !me) return;
    var d = null;
    try { d = brain.decide(v, me.id); } catch(e){ try { console.log("[PilotoIA] error interno:", e && e.message); } catch(_){} d = null; }
    if (!d) return; // espectador o sin disco
    that.room.setKeyState(Utils.keyState(d.x, d.y, d.kick));
  };

  this.onPlayerBallKick = function(playerId){
    lastToucher = playerId;
    var me = myPlayer(); if (active && brain && me && playerId===me.id) brain.notifyKick();
  };

  this.onGameStart = function(){ score = { 1: 0, 2: 0 }; lastToucher = null; if (active) notice(false); };
  this.onPositionsReset = function(){ lastToucher = null; };
  this.onPlayerJoin = function(){ if (active) notice(false); };

  this.onTeamGoal = function(teamId){
    if (teamId===1 || teamId===2) score[teamId]++;
    var me = myPlayer();
    if (active && that.mensajesChat && me && me.team && teamId===me.team.id && lastToucher===me.id) chat(fill(that.mensajeGol));
  };
  this.onGameEnd = function(winningTeamId){
    var me = myPlayer();
    if (active && that.mensajesChat && me && me.team && winningTeamId===me.team.id) chat(fill(that.mensajeVictoria));
  };

  // mientras juega la IA, el avatar se mantiene en 🤖
  this.onPlayerAvatarChange = function(id, value){
    var me = myPlayer();
    if (pending && me && id===me.id && value===BOT_AVATAR){ confirmActivation("avatar 🤖 visible"); return; }
    if (active && me && id===me.id && value!==BOT_AVATAR){ savedAvatar = value || ""; try { that.room.setAvatar(BOT_AVATAR); } catch(e){} }
  };

  function setProb(name, label, v){
    var n = parseInt(v);
    if (!(n>=0 && n<=100)) return local("Uso: "+that.comando+" "+label+" 0-100");
    that[name] = n; local("🤖 IA: "+label+" "+n+"%");
  }
  // procesa "#ia ..." escrito por vos; devuelve true si era un comando
  function handleCommand(message){
    if (typeof message!=="string") return false;
    var pre = String(that.comando || "#ia").toLowerCase(), m = message.trim().toLowerCase();
    if (m!==pre && m.indexOf(pre+" ")!==0) return false;
    var args = m.slice(pre.length).trim().split(/\s+/).filter(Boolean), a = args[0] || "";
    if (a==="on" || a==="activar") setOn(true);
    else if (a==="off" || a==="desactivar") setOn(false);
    else if (a==="") toggle();
    else if (a==="modo"){
      var mm = (args[1]||"").replace("defensa", "defensor");
      if (MODOS.indexOf(mm)<0) local("Uso: "+that.comando+" modo normal|1v1|defensor|arquero");
      else { that.modo = mm; local("🤖 IA en modo "+mm+"."); }
    }
    else if (a==="pase") setProb("probPase", "pase", args[1]);
    else if (a==="pared") setProb("probPared", "pared", args[1]);
    else if (a==="ole" || a==="olé" || a==="olear") setProb("probOle", "olé", args[1]);
    else if (a==="estado"){ var c = cfg(); local("🤖 IA "+(active?"activa":pending?"activándose":"apagada")+" · modo "+c.modo+" · pase "+c.pase+"% · pared "+c.pared+"% · olé "+c.ole+"%"); }
    else local("Comandos: "+that.comando+" on|off · modo normal|1v1|defensor|arquero · pase/pared/ole 0-100 · estado");
    return true;
  }
  this.onPlayerChat = function(id, message){
    var me = myPlayer();
    if (!me || id!==me.id || typeof message!=="string") return;
    if (pending && message===pending.text){ confirmActivation("aviso visible en el chat"); return; }
    if (!origSendChat) handleCommand(message); // solo si no pudimos interceptar el envío
  };

  // interceptar tus mensajes ANTES de que salgan a la sala: los comandos no se envían
  function patchChat(){
    var r = that.room;
    if (!r || patchedRoom===r || typeof r.sendChat!=="function") return;
    unpatchChat();
    origSendChat = r.sendChat; patchedRoom = r;
    r.sendChat = function(msg, targetId){
      try { if (targetId==null && handleCommand(msg)) return; } catch(e){}
      return origSendChat.apply(r, arguments);
    };
  }
  function unpatchChat(){
    if (patchedRoom && origSendChat){ try { if (patchedRoom.sendChat!==origSendChat) patchedRoom.sendChat = origSendChat; } catch(e){} }
    patchedRoom = null; origSendChat = null;
  }
  function keyName(e){ return (e.key || "").length===1 ? e.key.toUpperCase() : (e.key || ""); }
  function bindKey(){
    if (keyHandler || typeof document==="undefined") return;
    keyHandler = function(e){
      var want = String(that.tecla || "").trim(); if (!want) return;
      var t = e.target, tag = t && t.tagName;
      if (tag==="INPUT" || tag==="TEXTAREA" || (t && t.isContentEditable)) return;
      if (keyName(e).toLowerCase()===want.toLowerCase()){ e.preventDefault(); toggle(); }
    };
    document.addEventListener("keydown", keyHandler, true);
  }
  function unbindKey(){ if (keyHandler && typeof document!=="undefined") document.removeEventListener("keydown", keyHandler, true); keyHandler = null; }

  this.initialize = function(){ patchChat(); bindKey(); };
  this.finalize = function(){ if (active) setOn(false); cancelPending(); unpatchChat(); unbindKey(); };
};
