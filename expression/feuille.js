"use strict";

// La page qui se tourne : une feuille souple dessinée en WebGL par-dessus le
// livre, avec son éclairage et l'ombre qu'elle projette.
//
// Unité de longueur : la largeur d'une page. La reliure est en x = 0, u va de
// la reliure (0) au bord libre (1), v du haut (0) au bas (1).

function creerFeuille() {
  const toile = document.createElement("canvas");
  toile.id = "toile";
  toile.setAttribute("aria-hidden", "true");
  const gl = toile.getContext("webgl", { premultipliedAlpha: true, antialias: true });
  if (!gl) return null;

  const COLONNES = 48;
  const LIGNES = 24;
  const RECUL = 5; // distance de l'œil, pour la perspective

  const sommets = `
    attribute vec3 position;
    attribute vec2 repere;
    attribute float inclinaison;
    uniform vec2 centre, echelle;
    uniform float hauteur, sens, recul;
    varying vec2 uv;
    varying float pente;
    void main() {
      uv = repere;
      pente = inclinaison;
      float w = (recul - position.z) / recul;
      gl_Position = vec4(
        centre.x * w + position.x * sens * echelle.x,
        centre.y * w + (hauteur * 0.5 - position.y) * echelle.y,
        -position.z * 0.4 * w,
        w);
    }`;

  const fragments = `
    precision mediump float;
    uniform sampler2D recto, verso;
    uniform float miroir, reliure, opacite, ombre;
    uniform bool dosVierge;
    varying vec2 uv;
    varying float pente;
    void main() {
      if (ombre > 0.0) {
        gl_FragColor = vec4(0.0, 0.0, 0.0, ombre * smoothstep(0.0, 1.0, uv.x));
        return;
      }
      bool devant = gl_FrontFacing != (miroir > 0.5);
      float s = (miroir > 0.5) ? 1.0 - uv.x : uv.x;
      vec3 couleur;
      if (devant) {
        couleur = texture2D(recto, vec2(s, uv.y)).rgb;
      } else if (dosVierge) {
        // Dos d'une page seule : le recto se devine à travers le papier.
        couleur = mix(vec3(0.96), texture2D(recto, vec2(s, uv.y)).rgb, 0.09);
      } else {
        couleur = texture2D(verso, vec2(1.0 - s, uv.y)).rgb;
      }
      // À plat, la lumière vaut exactement 1 : aucun saut de teinte au début
      // ni à la fin du mouvement.
      float lumiere = mix(0.62, 1.0, pow(abs(pente), 0.7));
      // Même ombre de reliure que les pages immobiles (voir liseuse.css).
      float pli = 1.0 - reliure * max(0.0, 1.0 - uv.x / 0.09);
      gl_FragColor = vec4(couleur * lumiere * pli, 1.0) * opacite;
    }`;

  const compiler = (type, code) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, code);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s));
    return s;
  };
  const programme = gl.createProgram();
  gl.attachShader(programme, compiler(gl.VERTEX_SHADER, sommets));
  gl.attachShader(programme, compiler(gl.FRAGMENT_SHADER, fragments));
  gl.linkProgram(programme);
  if (!gl.getProgramParameter(programme, gl.LINK_STATUS)) return null;
  gl.useProgram(programme);

  const u = {};
  for (const nom of ["centre", "echelle", "hauteur", "sens", "recul", "recto", "verso",
    "miroir", "reliure", "opacite", "ombre", "dosVierge"]) {
    u[nom] = gl.getUniformLocation(programme, nom);
  }

  // Maillage : 6 nombres par sommet (x, y, z, u, v, inclinaison).
  const donnees = new Float32Array((COLONNES + 1) * (LIGNES + 1) * 6);
  const indices = [];
  for (let j = 0; j < LIGNES; j++) {
    for (let i = 0; i < COLONNES; i++) {
      const a = j * (COLONNES + 1) + i;
      const b = a + COLONNES + 1;
      indices.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);
  [["position", 3, 0], ["repere", 2, 12], ["inclinaison", 1, 20]].forEach(([nom, taille, debut]) => {
    const lieu = gl.getAttribLocation(programme, nom);
    gl.enableVertexAttribArray(lieu);
    gl.vertexAttribPointer(lieu, taille, gl.FLOAT, false, 24, debut);
  });

  const textures = [gl.createTexture(), gl.createTexture()];
  let cadre = null;

  // L'image est d'abord réduite à sa taille d'affichage : le texte reste net
  // et ne change pas d'aspect quand la page se pose.
  function charger(unite, image, l, h) {
    const reduite = document.createElement("canvas");
    reduite.width = l;
    reduite.height = h;
    const c = reduite.getContext("2d");
    c.fillStyle = "#fff";
    c.fillRect(0, 0, l, h);
    if (image) {
      c.imageSmoothingQuality = "high";
      c.drawImage(image, 0, 0, l, h);
    }
    gl.activeTexture(gl.TEXTURE0 + unite);
    gl.bindTexture(gl.TEXTURE_2D, textures[unite]);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, reduite);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  // Forme de la feuille à l'avancement t (0 : à droite, 1 : à gauche).
  // `biais` fait partir un coin avant l'autre.
  function plier(t, biais) {
    let k = 0;
    for (let j = 0; j <= LIGNES; j++) {
      const v = j / LIGNES;
      const tv = Math.min(1, Math.max(0, t + biais * (v - 0.5) * Math.sin(Math.PI * t)));
      // Le bord libre part en premier, la reliure suit.
      const base = Math.PI * Math.pow(tv, 1.7);
      const bord = Math.PI * (1 - Math.pow(1 - tv, 1.9));
      const angle = (s) => base + (bord - base) * Math.pow(s, 1.5);
      let x = 0;
      let z = 0;
      for (let i = 0; i <= COLONNES; i++) {
        const s = i / COLONNES;
        if (i > 0) {
          const milieu = angle(s - 0.5 / COLONNES);
          x += Math.cos(milieu) / COLONNES;
          z += Math.sin(milieu) / COLONNES;
        }
        donnees.set([x, v * cadre.h, z, s, v, Math.cos(angle(s))], k);
        k += 6;
      }
    }
  }

  // L'ombre est une bande à plat sous la feuille, aux bords fondus : pour
  // chaque rangée, elle couvre l'emprise de la page vue depuis la lumière.
  const ombres = new Float32Array(LIGNES * 3 * 6 * 6);
  function projeterOmbre() {
    const rangees = [];
    for (let j = 0; j <= LIGNES; j++) {
      let min = Infinity;
      let max = -Infinity;
      let haut = 0;
      for (let i = 0; i <= COLONNES; i++) {
        const k = (j * (COLONNES + 1) + i) * 6;
        const x = donnees[k] + donnees[k + 2] * 0.35;
        min = Math.min(min, x);
        max = Math.max(max, x);
        haut = Math.max(haut, donnees[k + 2]);
      }
      const flou = 0.03 + haut * 0.25;
      const y = donnees[j * (COLONNES + 1) * 6 + 1];
      rangees.push([[min - flou, y, 0], [min + flou * 0.3, y, 1],
        [Math.max(min + flou * 0.3, max - flou), y, 1], [max + flou, y, 0]]);
    }
    let k = 0;
    for (let j = 0; j < LIGNES; j++) {
      for (let i = 0; i < 3; i++) {
        const [a, b, c, d] = [rangees[j][i], rangees[j + 1][i], rangees[j][i + 1], rangees[j + 1][i + 1]];
        // Même sens de parcours que le maillage de la feuille.
        for (const [x, y, force] of [a, b, c, c, b, d]) {
          ombres.set([x, y, 0, force, 0, 1], k);
          k += 6;
        }
      }
    }
  }

  function envoyer() {
    gl.bufferData(gl.ARRAY_BUFFER, donnees, gl.DYNAMIC_DRAW);
    gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0);
  }

  return {
    toile,

    // `images` : [recto, verso] ; verso absent = page seule (téléphone).
    preparer({ images, largeur, hauteur, double, miroir }) {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      toile.width = Math.round(window.innerWidth * dpr);
      toile.height = Math.round(window.innerHeight * dpr);
      const l = Math.min(2048, Math.round(largeur * dpr));
      const h = Math.min(2048, Math.round(hauteur * dpr));
      charger(0, images[0], l, h);
      charger(1, images[1], l, h);
      cadre = { largeur, hauteur, h: hauteur / largeur, double, miroir, dpr };
    },

    // `reliureX`, `haut` : position de la reliure dans la fenêtre, en pixels.
    dessiner(t, biais, reliureX, haut) {
      if (!cadre) return;
      const { largeur, hauteur, double, miroir, dpr } = cadre;
      const W = window.innerWidth;
      const H = window.innerHeight;
      gl.viewport(0, 0, toile.width, toile.height);
      gl.disable(gl.SCISSOR_TEST);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      gl.uniform2f(u.centre, (reliureX / W) * 2 - 1, 1 - ((haut + hauteur / 2) / H) * 2);
      gl.uniform2f(u.echelle, (largeur / W) * 2, (largeur / H) * 2);
      gl.uniform1f(u.hauteur, cadre.h);
      gl.uniform1f(u.sens, miroir ? -1 : 1);
      gl.uniform1f(u.recul, RECUL);
      gl.uniform1i(u.recto, 0);
      gl.uniform1i(u.verso, 1);
      gl.uniform1f(u.miroir, miroir ? 1 : 0);
      gl.uniform1f(u.reliure, double ? 0.22 : 0);
      gl.uniform1i(u.dosVierge, double ? 0 : 1);
      // Page seule : la feuille s'efface en sortant par la gauche.
      const opacite = double ? 1 : Math.min(1, (1 - t) / 0.3);
      gl.uniform1f(u.opacite, opacite);

      plier(t, biais);

      // 1. L'ombre portée, limitée à la surface du livre.
      const gauche = double ? reliureX - largeur : reliureX;
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(gauche * dpr, (H - haut - hauteur) * dpr,
        (double ? 2 : 1) * largeur * dpr, hauteur * dpr);
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform1f(u.ombre, 0.34 * Math.pow(Math.sin(Math.PI * t), 0.6) * opacite + 0.0001);
      projeterOmbre();
      gl.bufferData(gl.ARRAY_BUFFER, ombres, gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.TRIANGLES, 0, ombres.length / 6);

      // 2. La feuille elle-même ; le test de profondeur gère ses replis.
      gl.disable(gl.SCISSOR_TEST);
      gl.enable(gl.DEPTH_TEST);
      gl.uniform1f(u.ombre, 0);
      envoyer();
    },

    effacer() {
      cadre = null;
      gl.disable(gl.SCISSOR_TEST);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    },
  };
}
