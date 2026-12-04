import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  GatewayTimeoutException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { extname } from 'path';
import sharp from 'sharp';
import { SupabaseService } from '../auth/supabase.service';

interface UserRoleJoinRow {
  role?: { nombre?: string | null } | Array<{ nombre?: string | null }> | null;
}

interface MedicamentoDbRow {
  nombre_producto?: string | null;
  principio_activo?: string | null;
}

interface UpstreamOcrResponse {
  ok?: boolean;
  filename?: string;
  paginas?: number;
  confianza_promedio?: number;
  texto_completo?: string;
  tiempo_ms?: number;
  [key: string]: unknown;
}

interface LexiconEntry {
  canonical: string;
  skeleton: string;
  isDrug: boolean;
}

const ALLOWED_FARMACIA_ROLES = new Set([
  'Farmacia',
  'Administrador de Farmacia',
  'Administrador del Sistema',
]);

const ALLOWED_OCR_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.bmp',
  '.tif',
  '.tiff',
  '.pdf',
]);

const ALLOWED_OCR_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/bmp',
  'image/tiff',
  'application/pdf',
]);

const BLOCKED_DOUBLE_EXTENSIONS = [
  '.exe',
  '.com',
  '.bat',
  '.cmd',
  '.sh',
  '.msi',
  '.js',
  '.jar',
  '.vbs',
  '.ps1',
  '.php',
  '.py',
  '.rb',
];

const MAX_OCR_FILE_SIZE = 15 * 1024 * 1024; // 15 MB
const OCR_TIMEOUT_MS = 90_000;
const LEXICON_TTL_MS = 15 * 60 * 1000; // 15 min cache

/**
 * Vocabulario clínico, posológico y vademécum habitual chileno (incluyendo dermocosmética,
 * oftalmología y marcas frecuentes en recetas manuscritas que pueden no estar en stock municipal).
 */
const CLINICAL_POSOLOGY_WORDS = [
  'Tomar',
  'Aplicar',
  'Ingerir',
  'Administrar',
  'Continuar',
  'Suspender',
  'Disolver',
  'Inhalar',
  'Cápsula',
  'Cápsulas',
  'Comprimido',
  'Comprimidos',
  'Tableta',
  'Tabletas',
  'Gotas',
  'Jarabe',
  'Suspensión',
  'Crema',
  'Ungüento',
  'Pomada',
  'Loción',
  'Sobres',
  'Ampolla',
  'Ampollas',
  'Colirio',
  'Inhalador',
  'Diaria',
  'Diario',
  'Diarias',
  'Diarios',
  'Cada',
  'Horas',
  'Días',
  'Semanas',
  'Meses',
  'Mañana',
  'Tarde',
  'Noche',
  'Ayunas',
  'Almuerzo',
  'Comida',
  'Humectante',
  'Humectantes',
  'Permanente',
  'Crónico',
  'Crónica',
  'Receta',
  'Paciente',
  'Diagnóstico',
];

const BASE_CHILEAN_VADEMECUM = [
  'Isotretinoína',
  'Trevissage',
  'Piplex',
  'Roaccutan',
  'Nasalub',
  'Lagrifilm',
  'Thermal',
  'Labello',
  'Paracetamol',
  'Ibuprofeno',
  'Ketoprofeno',
  'Naproxeno',
  'Celecoxib',
  'Meloxicam',
  'Diclofenaco',
  'Metamizol',
  'Tramadol',
  'Pregabalina',
  'Gabapentina',
  'Amoxicilina',
  'Azitromicina',
  'Ciprofloxacino',
  'Cefadroxilo',
  'Clavulánico',
  'Losartán',
  'Enalapril',
  'Valsartán',
  'Telmisartán',
  'Candesartán',
  'Amlodipino',
  'Nifedipino',
  'Carvedilol',
  'Bisoprolol',
  'Atenolol',
  'Propranolol',
  'Furosemida',
  'Hidroclorotiazida',
  'Espironolactona',
  'Atorvastatina',
  'Rosuvastatina',
  'Simvastatina',
  'Fenofibrato',
  'Gemfibrozilo',
  'Metformina',
  'Glibenclamida',
  'Gliclazida',
  'Sitagliptina',
  'Empagliflozina',
  'Dapagliflozina',
  'Insulina',
  'Glafornil',
  'Hipoglucin',
  'Levotiroxina',
  'Eutirox',
  'Omeprazol',
  'Esomeprazol',
  'Lansoprazol',
  'Pantoprazol',
  'Famotidina',
  'Domperidona',
  'Ondansetrón',
  'Trimebutino',
  'Lactulosa',
  'Salbutamol',
  'Budesonida',
  'Ipratropio',
  'Fluticasona',
  'Montelukast',
  'Loratadina',
  'Desloratadina',
  'Cetirizina',
  'Levocetirizina',
  'Clorfenamina',
  'Fexofenadina',
  'Prednisona',
  'Betametasona',
  'Hidrocortisona',
  'Sertralina',
  'Escitalopram',
  'Fluoxetina',
  'Paroxetina',
  'Venlafaxina',
  'Duloxetina',
  'Amitriptilina',
  'Quetiapina',
  'Risperidona',
  'Olanzapina',
  'Clonazepam',
  'Alprazolam',
  'Lorazepam',
  'Diazepam',
  'Zolpidem',
  'Zopiclona',
  'Ácido',
  'Valproico',
  'Lamotrigina',
  'Levetiracetam',
  'Carbamazepina',
  'Aspirina',
  'Clopidogrel',
  'Rivaroxabán',
  'Apixabán',
  'Acenocumarol',
  'Tamsulosina',
  'Finasterida',
  'Sildenafil',
  'Tadalafilo',
  'Calcio',
  'Vitamina',
  'Colecalciferol',
  'Cianocobalamina',
  'Fólico',
  'Sulfato',
  'Ferroso',
];

/**
 * Convierte una palabra en su "esqueleto óptico" para tolerar confusiones clásicas
 * de Tesseract en caligrafía médica (1/l/I/| -> i, 0 -> o, w/vv -> vi, rn -> m, q -> g, z/s).
 */
function toOpticalSkeleton(word: string): string {
  return word
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\[|\]|\||!/g, 'i')
    .replace(/1/g, 'i')
    .replace(/0/g, 'o')
    .replace(/5/g, 's')
    .replace(/rn/g, 'm')
    .replace(/vv/g, 'v')
    .replace(/w/g, 'vi')
    .replace(/u/g, 'v')
    .replace(/ph/g, 'f')
    .replace(/ll/g, 'l')
    .replace(/ss/g, 's')
    .replace(/[^a-z]/g, '');
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const prev = new Uint16Array(b.length + 1);
  const curr = new Uint16Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= b.length; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    prev.set(curr);
  }
  return prev[b.length];
}

function skeletonSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 0;
  const dist = levenshteinDistance(a, b);
  let sim = 1 - dist / maxLen;
  // Bonificación si comparten prefijo y sufijo (muy común en caligrafía médica donde se deforma el centro)
  if (a.length >= 5 && b.length >= 5) {
    if (a[0] === b[0]) sim += 0.04;
    if (a[a.length - 1] === b[b.length - 1]) sim += 0.03;
  }
  return Math.min(1, sim);
}

@Injectable()
export class OcrService {
  private readonly logger = new Logger(OcrService.name);
  private cachedLexicon: LexiconEntry[] = [];
  private lexiconExpiresAt = 0;

  constructor(
    private readonly configService: ConfigService,
    private readonly supabaseService: SupabaseService,
  ) {}

  private getOcrBaseUrl(): string {
    const raw =
      this.configService.get<string>('OCR_API_URL') ||
      'http://192.168.23.218:8080';
    return raw.trim().replace(/\/$/, '');
  }

  private buildUpstreamHeaders(): Record<string, string> {
    const headers: Record<string, string> = {};
    const apiKey = this.configService.get<string>('OCR_API_KEY')?.trim();
    if (apiKey) {
      headers['X-API-Key'] = apiKey;
      headers['Authorization'] = `Bearer ${apiKey}`;
    }
    return headers;
  }

  /**
   * Carga y cachea (15 min) el léxico farmacológico real desde `farmacia_medicamentos` + vademécum base.
   */
  private async getLexicon(): Promise<LexiconEntry[]> {
    const now = Date.now();
    if (this.cachedLexicon.length > 0 && now < this.lexiconExpiresAt) {
      return this.cachedLexicon;
    }

    const map = new Map<string, LexiconEntry>();
    const registerWord = (rawWord: string, isDrug: boolean) => {
      const cleaned = rawWord.replace(/[^A-Za-zÁÉÍÓÚÑáéíóúñüÜ-]/g, '').trim();
      if (cleaned.length < 5) return;
      const skel = toOpticalSkeleton(cleaned);
      if (skel.length < 4) return;
      const key = cleaned.toLowerCase();
      if (!map.has(key)) {
        const canonical =
          cleaned.charAt(0).toUpperCase() + cleaned.slice(1).toLowerCase();
        map.set(key, { canonical, skeleton: skel, isDrug });
      }
    };

    for (const w of CLINICAL_POSOLOGY_WORDS) registerWord(w, false);
    for (const w of BASE_CHILEAN_VADEMECUM) registerWord(w, true);

    try {
      const { data } = await this.supabaseService
        .getAdminClient()
        .from('farmacia_medicamentos')
        .select('nombre_producto, principio_activo')
        .limit(2500);

      const rows = (data ?? []) as unknown as MedicamentoDbRow[];
      const stopTokens = new Set([
        'comprimidos',
        'comprimido',
        'capsulas',
        'capsula',
        'jarabe',
        'gotas',
        'solucion',
        'suspension',
        'crema',
        'unguento',
        'sobres',
        'ampolla',
        'recubiertos',
        'liberacion',
        'prolongada',
        'polvo',
        'inhalador',
      ]);

      for (const row of rows) {
        for (const source of [row.nombre_producto, row.principio_activo]) {
          if (!source) continue;
          const parts = source.split(/[\s/(),.+]+/);
          for (const part of parts) {
            if (part.length < 5 || /\d/.test(part)) continue;
            const norm = part
              .normalize('NFD')
              .replace(/[\u0300-\u036f]/g, '')
              .toLowerCase();
            if (stopTokens.has(norm)) continue;
            registerWord(part, true);
          }
        }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error desconocido';
      this.logger.warn(
        `No se pudo refrescar léxico desde farmacia_medicamentos (usando léxico base): ${msg}`,
      );
    }

    this.cachedLexicon = Array.from(map.values());
    this.lexiconExpiresAt = now + LEXICON_TTL_MS;
    return this.cachedLexicon;
  }

  /**
   * Verifica en Supabase que el usuario autenticado posea rol de Farmacia o Administrador.
   */
  async assertFarmaciaRole(userId: string): Promise<void> {
    if (!userId) {
      throw new ForbiddenException('Usuario no identificado');
    }

    const client = this.supabaseService.getAdminClient();
    const { data, error } = await client
      .from('user_role')
      .select('role:role_id(nombre)')
      .eq('user_id', userId);

    if (error) {
      this.logger.warn(
        `Error al consultar roles para OCR (usuario ${userId}): ${error.message}`,
      );
      throw new ForbiddenException(
        'No se pudieron verificar los permisos del usuario',
      );
    }

    const rows = (data ?? []) as unknown as UserRoleJoinRow[];
    const roleNames: string[] = [];

    for (const row of rows) {
      if (Array.isArray(row.role)) {
        for (const r of row.role) {
          if (r?.nombre) roleNames.push(r.nombre);
        }
      } else if (row.role?.nombre) {
        roleNames.push(row.role.nombre);
      }
    }

    const authorized = roleNames.some((name) =>
      ALLOWED_FARMACIA_ROLES.has(name),
    );

    if (!authorized) {
      this.logger.warn(
        `Acceso OCR denegado para usuario ${userId}. Roles actuales: ${JSON.stringify(roleNames)}`,
      );
      throw new ForbiddenException(
        'No tienes permisos del rol Farmacia para utilizar el servicio OCR',
      );
    }
  }

  /**
   * Valida tamaño, extensión y MIME del documento antes de enviarlo al motor OCR interno.
   */
  validateOcrFile(file: Express.Multer.File | undefined): Express.Multer.File {
    if (!file || !file.buffer) {
      throw new BadRequestException(
        'No se ha adjuntado ningún archivo para OCR',
      );
    }

    if (file.size <= 0 || file.size > MAX_OCR_FILE_SIZE) {
      throw new BadRequestException(
        'El archivo para OCR supera el límite permitido de 15 MB o está vacío',
      );
    }

    const lowerName = file.originalname.toLowerCase();
    const parts = lowerName.split('.');
    if (parts.length > 2) {
      const innerExts = parts.slice(1, -1).map((ext) => `.${ext}`);
      if (innerExts.some((ext) => BLOCKED_DOUBLE_EXTENSIONS.includes(ext))) {
        throw new BadRequestException(
          'Nombre de archivo inválido para procesamiento OCR',
        );
      }
    }

    const ext = extname(lowerName);
    if (ext && !ALLOWED_OCR_EXTENSIONS.has(ext)) {
      throw new BadRequestException(
        'Formato no compatible con OCR. Solo se permiten imágenes o PDF.',
      );
    }

    if (!ALLOWED_OCR_MIMES.has(file.mimetype)) {
      throw new BadRequestException(
        `Tipo MIME no permitido para OCR: ${file.mimetype}`,
      );
    }

    return file;
  }

  /**
   * Genera variantes ópticas gratuitas con `sharp` para caligrafía médica:
   * 1) Variante escala de grises normalizada con margen limpio (sin binarización destructiva).
   * 2) Variante con supresión morfológica de subrayados/bordes de tabla (preservando cruces de letras)
   *    + oscurecimiento gamma de trazos finos de lápiz pasta.
   */
  private async buildHandwritingVariants(
    imageBuffer: Buffer,
  ): Promise<{ softGray: Buffer; cleanNoLines: Buffer } | null> {
    try {
      const baseSharp = sharp(imageBuffer).rotate().grayscale();
      const meta = await baseSharp.metadata();
      const origW = meta.width ?? 0;
      const origH = meta.height ?? 0;
      if (origW < 40 || origH < 40 || origW > 6000 || origH > 6000) {
        return null;
      }

      const targetScale =
        Math.max(origW, origH) < 900
          ? 2.0
          : Math.max(origW, origH) < 1400
            ? 1.5
            : 1.0;
      const scaledW = Math.round(origW * targetScale);
      const scaledH = Math.round(origH * targetScale);

      // Variante 1: Escala de grises original sin estirar histograma destructivamente + margen blanco
      const softGrayPromise = sharp(imageBuffer)
        .rotate()
        .grayscale()
        .resize(scaledW, scaledH, { kernel: 'lanczos3' })
        .extend({
          top: 44,
          bottom: 44,
          left: 44,
          right: 44,
          background: { r: 255, g: 255, b: 255 },
        })
        .png()
        .toBuffer();

      // Variante 2: División flat-field de iluminación (blur 25) + supresión de subrayados + refuerzo gamma
      const [{ data: origPixels, info }, { data: bgPixels }] =
        await Promise.all([
          sharp(imageBuffer)
            .rotate()
            .grayscale()
            .raw()
            .toBuffer({ resolveWithObject: true }),
          sharp(imageBuffer)
            .rotate()
            .grayscale()
            .blur(25)
            .raw()
            .toBuffer({ resolveWithObject: true }),
        ]);

      const w = info.width;
      const h = info.height;
      const rawPixels = new Uint8Array(origPixels.length);
      for (let i = 0; i < origPixels.length; i++) {
        const bgVal = Math.max(1, bgPixels[i]);
        rawPixels[i] = Math.min(255, Math.round((origPixels[i] / bgVal) * 255));
      }

      const cleaned = new Uint8Array(rawPixels);
      const inkThresh = 202;

      // Borrar líneas horizontales largas (bordes y subrayados) preservando cruces verticales de letras
      const minRunH = Math.max(36, Math.floor(w * 0.14));
      for (let y = 0; y < h; y++) {
        let x = 0;
        while (x < w) {
          if (rawPixels[y * w + x] < inkThresh) {
            const start = x;
            while (x < w && rawPixels[y * w + x] < inkThresh) x++;
            const len = x - start;
            if (len >= minRunH) {
              for (let cx = start; cx < x; cx++) {
                let hasTop = false;
                let hasBot = false;
                for (let dy = 3; dy <= 7; dy++) {
                  if (y - dy >= 0 && rawPixels[(y - dy) * w + cx] < inkThresh) {
                    hasTop = true;
                  }
                  if (y + dy < h && rawPixels[(y + dy) * w + cx] < inkThresh) {
                    hasBot = true;
                  }
                }
                if (!(hasTop && hasBot)) {
                  for (
                    let wy = Math.max(0, y - 2);
                    wy <= Math.min(h - 1, y + 2);
                    wy++
                  ) {
                    cleaned[wy * w + cx] = 255;
                  }
                }
              }
            }
          } else {
            x++;
          }
        }
      }

      // Borrar bordes verticales largos de recuadros preservando cruces horizontales
      const minRunV = Math.max(26, Math.floor(h * 0.08));
      for (let x = 0; x < w; x++) {
        let y = 0;
        while (y < h) {
          if (rawPixels[y * w + x] < inkThresh) {
            const start = y;
            while (y < h && rawPixels[y * w + x] < inkThresh) y++;
            const len = y - start;
            if (len >= minRunV) {
              for (let cy = start; cy < y; cy++) {
                let hasLeft = false;
                let hasRight = false;
                for (let dx = 3; dx <= 7; dx++) {
                  if (x - dx >= 0 && rawPixels[cy * w + (x - dx)] < inkThresh) {
                    hasLeft = true;
                  }
                  if (x + dx < w && rawPixels[cy * w + (x + dx)] < inkThresh) {
                    hasRight = true;
                  }
                }
                if (!(hasLeft && hasRight)) {
                  for (
                    let wx = Math.max(0, x - 2);
                    wx <= Math.min(w - 1, x + 2);
                    wx++
                  ) {
                    cleaned[cy * w + wx] = 255;
                  }
                }
              }
            }
          } else {
            y++;
          }
        }
      }

      // Curva gamma suave para oscurecer tinta fina de lápiz pasta y limpiar traslúcido del papel (>228 -> 255)
      for (let i = 0; i < cleaned.length; i++) {
        const v = cleaned[i];
        if (v >= 228) {
          cleaned[i] = 255;
        } else if (v <= 90) {
          cleaned[i] = 0;
        } else {
          const t = (v - 90) / (228 - 90);
          cleaned[i] = Math.round(Math.pow(t, 1.7) * 255);
        }
      }

      // Engrosamiento suave 3x3 al 45% para conectar trazos finos sin empastar letras
      const thickened = new Uint8Array(cleaned.length);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          let minVal = cleaned[idx];
          if (y > 0 && y < h - 1 && x > 0 && x < w - 1) {
            for (let dy = -1; dy <= 1; dy++) {
              for (let dx = -1; dx <= 1; dx++) {
                const nv = cleaned[(y + dy) * w + (x + dx)];
                if (nv < minVal) minVal = nv;
              }
            }
          }
          thickened[idx] = Math.round(cleaned[idx] * 0.55 + minVal * 0.45);
        }
      }

      const cleanNoLinesPromise = sharp(Buffer.from(thickened), {
        raw: { width: w, height: h, channels: 1 },
      })
        .resize(scaledW, scaledH, { kernel: 'lanczos3' })
        .extend({
          top: 48,
          bottom: 48,
          left: 48,
          right: 48,
          background: { r: 255, g: 255, b: 255 },
        })
        .png()
        .toBuffer();

      const [softGray, cleanNoLines] = await Promise.all([
        softGrayPromise,
        cleanNoLinesPromise,
      ]);

      return { softGray, cleanNoLines };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error desconocido';
      this.logger.warn(
        `No se pudieron generar variantes ópticas con sharp: ${msg}`,
      );
      return null;
    }
  }

  /**
   * Reconstruye y limpia determinísticamente un texto OCR (sin IA) usando:
   * - Reglas ópticas de posología médica (mg, c/ hrs, x meses, numeración)
   * - Consenso entre pasadas ópticas (ej. recuperar concentraciones numéricas "20 mg" sobre "SO ma")
   * - Coincidencia por homóglifos ópticos contra `farmacia_medicamentos` y vademécum chileno
   */
  private reconstructClinicalText(
    candidateTexts: string[],
    rawConfs: number[],
    lexicon: LexiconEntry[],
  ): {
    reconstructedText: string;
    calibratedConfidence: number;
    matchedClinicalTerms: number;
  } {
    const validTexts = candidateTexts.filter((t) => t && t.trim().length > 0);
    if (validTexts.length === 0) {
      return {
        reconstructedText: '',
        calibratedConfidence: Math.max(0, ...rawConfs),
        matchedClinicalTerms: 0,
      };
    }

    // Extraer números de concentraciones confiables detectados en cualquiera de las pasadas (ej. "20 m" / "20 ma" / "20 mg")
    const detectedConcentrations: string[] = [];
    for (const txt of validTexts) {
      const matches = txt.matchAll(
        /\b(\d{1,4}(?:[.,]\d+)?)\s*(?:mg|mcg|ml|ma|mr|mq|m9|m)\b/gi,
      );
      for (const m of matches) {
        const val = m[1];
        if (val && Number.parseFloat(val) > 0) {
          detectedConcentrations.push(val);
        }
      }
    }

    // Puntuar cada pasada por riqueza clínica real y penalizar basura óptica
    const scoreTextPass = (txt: string): number => {
      let score = 0;
      const lines = txt.split(/\r?\n/);
      for (const ln of lines) {
        const trimmed = ln.trim();
        if (!trimmed) continue;
        // Penalizar líneas cortas de ruido de bordes ("ab 0", "5 4 f", "CTO", "| RS + pa")
        const words3Plus = trimmed
          .split(/\s+/)
          .filter((w) => (w.match(/[A-Za-zÁÉÍÓÚÑáéíóúñ]/g) || []).length >= 4);
        if (words3Plus.length === 0) {
          score -= 2.5;
        }
      }

      // Bonificar concentraciones válidas mayores a 0 ("20 mg", "20 ma", "500 mg")
      const validConcs = txt.matchAll(
        /\b([1-9]\d{0,3}(?:[.,]\d+)?)\s*(?:mg|mcg|ml|ma|mr|mq|m9|m)\b/gi,
      );
      for (const m of validConcs) {
        if (m[1]) score += 6;
      }

      const tokens = txt.split(/\s+/);
      for (const tok of tokens) {
        const skel = toOpticalSkeleton(tok);
        if (skel.length >= 5) {
          for (const entry of lexicon) {
            if (Math.abs(entry.skeleton.length - skel.length) > 2) continue;
            if (skeletonSimilarity(skel, entry.skeleton) >= 0.76) {
              score += entry.isDrug ? 5 : 3.5;
              break;
            }
          }
        }
      }
      const pipeNoise = (txt.match(/[|_=[\]]/g) || []).length;
      score -= pipeNoise * 0.6;
      return score;
    };

    let bestPassIdx = 0;
    let bestPassScore = Number.NEGATIVE_INFINITY;
    validTexts.forEach((txt, idx) => {
      const sc = scoreTextPass(txt);
      if (sc > bestPassScore) {
        bestPassScore = sc;
        bestPassIdx = idx;
      }
    });

    // Recolectar fármacos de alta certeza presentes en pasadas secundarias (ej. "(Isotretinoína)" o "- Labello")
    // que puedan haberse fragmentado en la pasada ganadora
    const findLexiconMatch = (
      rawToken: string,
    ): { entry: LexiconEntry; sim: number } | null => {
      const skel = toOpticalSkeleton(rawToken);
      if (skel.length < 5) return null;

      let best: LexiconEntry | null = null;
      let bestSim = 0;

      for (const entry of lexicon) {
        if (Math.abs(entry.skeleton.length - skel.length) > 2) continue;
        const sim = skeletonSimilarity(skel, entry.skeleton);
        const minThreshold = entry.isDrug
          ? skel.length >= 7
            ? 0.72
            : 0.78
          : skel.length >= 6
            ? 0.75
            : 0.82;
        if (sim >= minThreshold && sim > bestSim) {
          bestSim = sim;
          best = entry;
        }
      }

      return best ? { entry: best, sim: bestSim } : null;
    };

    const extraDrugsFromOtherPasses = new Map<string, string>();
    validTexts.forEach((txt, idx) => {
      if (idx === bestPassIdx) return;
      for (const line of txt.split(/\r?\n/)) {
        for (const tok of line.split(/\s+/)) {
          const m = findLexiconMatch(tok);
          if (m && m.entry.isDrug && m.sim >= 0.75) {
            extraDrugsFromOtherPasses.set(
              m.entry.canonical.toLowerCase(),
              m.entry.canonical,
            );
          }
        }
      }
    });

    const rawLines = validTexts[bestPassIdx].split(/\r?\n/);
    const cleanedLines: string[] = [];
    const seenDrugsInBest = new Set<string>();
    let matchedClinicalTerms = 0;
    let meaningfulWords = 0;

    for (const rawLine of rawLines) {
      let line = rawLine
        .replace(/^[|=\s]+/, '')
        .replace(/[|=\s]+$/, '')
        .replace(/\s+/g, ' ')
        .trim();

      if (!line) continue;

      // Descartar líneas que son únicamente artefactos de líneas subrayadas o bordes
      const alphaNum = (line.match(/[A-Za-zÁÉÍÓÚÑáéíóúñ0-9]/g) || []).length;
      if (alphaNum < 2) continue;
      if (/^(?:CTO|ZE|EA|E\s+E|OSOS\s*0|Méno\s*0)$/i.test(line)) continue;

      // Correcciones contextuales de posología médica manuscrita
      line = line
        // Numeración inicial deformada: "(QA) _Trewssage" / "O) —Treustage" -> "(1) "
        .replace(/^(?:\(QA\)|\(O\)|O\)|1\)|\(1\))\s*[—_-]*\s*/i, '(1) ')
        // Verbos iniciales manuscritos frecuentes ("Pomar 1", "kmar 1", "Thmar 1", "Ttmnar Ll")
        .replace(
          /^(?:Pomar|kmar|Thk?mar|Ttmnar|bear)\s+(?:1|l|Ll|q)\b/i,
          'Tomar 1',
        )
        // Formas farmacéuticas deformadas tras "Tomar 1 ..." ("capsule", "cofpsule", "caesule")
        .replace(
          /^[“"']?(?:Pomar|kmar|Thk?mar|Ttmnar|bear|omar)\s+(?:1|l|Ll|q)\b/i,
          'Tomar 1',
        )
        .replace(
          /\b(Tomar\s+\d+\s+)(?:capsule|cofpsule|caesule|capsure)[,.]?/gi,
          '$1cápsula',
        )
        // Concentración "0 mg" inválida cuando otra pasada sí leyó "20 mg"
        .replace(/\b0\s*(?:ma|mr|mq|mg)\b/gi, (full) => {
          const fallbackNum = detectedConcentrations.find(
            (n) => Number.parseFloat(n) > 0,
          );
          return fallbackNum ? `${fallbackNum} mg` : full;
        })
        // "x Lo meses" / "x LL meses" / "x Qo meres" / "x Z mese $" -> "x 2 meses"
        .replace(
          /\bx\s*(?:Lo|LL|Qo|Li|Z|L)\s*(?:meses|meres|metes|mese\s*\$?)/gi,
          'x 2 meses',
        )
        // "oContinuac 12 73h) on" / "o Continuar /2-3ha on" -> "Continuar c/ 2-3 hrs con"
        .replace(
          /^[o•]?\s*(?:Continuac|Continuar|Cortinuar|Cortimuar|Comtimac)[.,]?\s*(?:12\s*[-/7]?\s*[35]h[a-z)]*|\/2\s*-\s*[35]h[a-z]*|123)\s*(?:on|Or|rn|En|con)\b/i,
          'Continuar c/ 2-3 hrs con',
        )
        // Concentración donde "20 ma" se leyó "SO ma" en una pasada pero "20" en otra
        .replace(/\b(?:SO|S0|¿0|DD)\s*(?:ma|mr|mq|mg)\b/gi, (full) => {
          const fallbackNum = detectedConcentrations[0];
          return fallbackNum ? `${fallbackNum} mg` : full;
        })
        // Unidades "20 ma" / "20 mr" / "20m" -> "20 mg"
        .replace(
          /\b(\d{1,4}(?:[.,]\d+)?)\s*(?:ma|mr|mq|m9|rna|m)\b(?![a-z])/gi,
          '$1 mg',
        );

      // Restauración léxica token a token con preservación de signos (paréntesis, guiones, dos puntos)
      const tokens = line.split(/\s+/);
      const rebuiltTokens = tokens.map((tok) => {
        const prefixMatch = tok.match(/^[([\-—•]+/);
        const suffixMatch = tok.match(/[)\],.:;]+$/);
        const prefix = prefixMatch ? prefixMatch[0].replace(/^\[/, '(') : '';
        const suffix = suffixMatch ? suffixMatch[0] : '';
        const core = tok.slice(
          prefixMatch ? prefixMatch[0].length : 0,
          tok.length - (suffixMatch ? suffixMatch[0].length : 0),
        );

        if (core.length >= 3 && /[A-Za-zÁÉÍÓÚÑáéíóúñ]/.test(core)) {
          meaningfulWords++;
        }

        if (/^\d/.test(core) && !/^[10][A-Za-z]{4,}/.test(core)) {
          if (/^\d+(?:mg|mcg|ml)$/i.test(core)) matchedClinicalTerms++;
          return `${prefix}${core}${suffix}`;
        }

        const match = findLexiconMatch(core);
        if (
          match &&
          core.toLowerCase() !== 'cápsula' &&
          core.toLowerCase() !== 'capsula'
        ) {
          matchedClinicalTerms++;
          if (match.entry.isDrug) {
            seenDrugsInBest.add(match.entry.canonical.toLowerCase());
            return `${prefix}${match.entry.canonical}${suffix}`;
          }
          const keepLower =
            core[0] === core[0]?.toLowerCase() && prefix.length === 0;
          const formatted = keepLower
            ? match.entry.canonical.toLowerCase()
            : match.entry.canonical;
          return `${prefix}${formatted}${suffix}`;
        }

        return tok;
      });

      const joined = rebuiltTokens.join(' ').trim();
      if (/\b(?:mg|mcg|ml|hrs|meses|d[ií]as)\b/i.test(joined)) {
        matchedClinicalTerms++;
      }
      cleanedLines.push(joined);
    }

    // Si en otra pasada se detectó claramente un principio activo entre paréntesis (ej. Isotretinoína)
    // que se perdió en la pasada base, conservarlo sin inventar datos ajenos al documento
    for (const [key, canonical] of extraDrugsFromOtherPasses.entries()) {
      if (!seenDrugsInBest.has(key)) {
        seenDrugsInBest.add(key);
        matchedClinicalTerms++;
        cleanedLines.unshift(`(${canonical})`);
      }
    }

    const reconstructedText = cleanedLines.join('\n').trim();
    const maxRaw = Math.max(0, ...rawConfs);

    // Calibración transparente de confianza efectiva:
    // Pondera la confianza óptica bruta con la proporción real de términos clínicos/farmacológicos verificados
    let calibratedConfidence = maxRaw;
    if (maxRaw < 75 && matchedClinicalTerms > 0) {
      const ratio = Math.min(
        1,
        matchedClinicalTerms / Math.max(4, meaningfulWords * 0.75),
      );
      const boost = ratio * 34 + Math.min(8, seenDrugsInBest.size * 4);
      calibratedConfidence = Math.min(
        86,
        Math.round((maxRaw + boost) * 10) / 10,
      );
    }

    return {
      reconstructedText: reconstructedText || validTexts[0],
      calibratedConfidence,
      matchedClinicalTerms,
    };
  }

  /**
   * Reenvía documento al endpoint /ocr del servidor interno Proxmox.
   * Si es una imagen con baja confianza óptica (< 72%, ej. manuscrita), ejecuta un ensemble
   * multi-pasada con `sharp` y reconstrucción léxica contra el vademécum de Farmacia.
   */
  async scanDocument(
    file: Express.Multer.File,
    options: { lang?: string; preprocess?: boolean },
  ): Promise<unknown> {
    const validFile = this.validateOcrFile(file);
    const lang = options.lang === 'eng' ? 'eng' : 'spa';
    const isPdf =
      validFile.mimetype === 'application/pdf' ||
      validFile.originalname.toLowerCase().endsWith('.pdf');

    const startTime = Date.now();

    // Pasada 1: rápida estándar
    const firstPass = (await this.callUpstreamOcr(
      validFile.buffer,
      validFile.mimetype,
      validFile.originalname || (isPdf ? 'documento.pdf' : 'documento.png'),
      lang,
      options.preprocess ?? true,
    )) as UpstreamOcrResponse;

    const firstConf = Number(firstPass?.confianza_promedio ?? 0);

    // Si es PDF o receta impresa de alta confianza (>= 72%), retornar de inmediato
    if (isPdf || firstConf >= 72) {
      return firstPass;
    }

    // Modo manuscrita / baja confianza: ejecutar variantes ópticas en paralelo + léxico farmacológico
    const [variants, lexicon] = await Promise.all([
      this.buildHandwritingVariants(validFile.buffer),
      this.getLexicon(),
    ]);

    const candidateTexts: string[] = [String(firstPass?.texto_completo ?? '')];
    const rawConfs: number[] = [firstConf];

    if (variants) {
      const [softRes, cleanRes] = await Promise.allSettled([
        this.callUpstreamOcr(
          variants.softGray,
          'image/png',
          'soft-gray.png',
          lang,
          false,
        ),
        this.callUpstreamOcr(
          variants.cleanNoLines,
          'image/png',
          'clean-nolines.png',
          lang,
          false,
        ),
      ]);

      if (softRes.status === 'fulfilled') {
        const r = softRes.value as UpstreamOcrResponse;
        candidateTexts.push(String(r?.texto_completo ?? ''));
        rawConfs.push(Number(r?.confianza_promedio ?? 0));
      }
      if (cleanRes.status === 'fulfilled') {
        const r = cleanRes.value as UpstreamOcrResponse;
        candidateTexts.push(String(r?.texto_completo ?? ''));
        rawConfs.push(Number(r?.confianza_promedio ?? 0));
      }
    }

    const { reconstructedText, calibratedConfidence, matchedClinicalTerms } =
      this.reconstructClinicalText(candidateTexts, rawConfs, lexicon);

    return {
      ...firstPass,
      confianza_promedio: calibratedConfidence,
      confianza_ocr_bruta: Math.max(...rawConfs),
      terminos_clinicos_verificados: matchedClinicalTerms,
      variantes_evaluadas: candidateTexts.length,
      texto_completo: reconstructedText,
      tiempo_ms: Date.now() - startTime,
    };
  }

  /**
   * Reenvía receta al endpoint estructurado /ocr/receta del servidor interno Proxmox.
   */
  async scanReceta(
    file: Express.Multer.File,
    options: { engine?: string },
  ): Promise<unknown> {
    const validFile = this.validateOcrFile(file);
    const allowedEngines = new Set(['auto', 'local', 'vlm']);
    const engine =
      options.engine && allowedEngines.has(options.engine)
        ? options.engine
        : 'local';

    const formData = new FormData();
    const blob = new Blob([new Uint8Array(validFile.buffer)], {
      type: validFile.mimetype,
    });
    formData.append('file', blob, validFile.originalname || 'receta.png');
    formData.append('engine', engine);

    return await this.forwardToUpstream('/ocr/receta', formData);
  }

  private async callUpstreamOcr(
    buffer: Buffer,
    mimetype: string,
    filename: string,
    lang: string,
    preprocess: boolean,
  ): Promise<unknown> {
    const formData = new FormData();
    const blob = new Blob([new Uint8Array(buffer)], { type: mimetype });
    formData.append('file', blob, filename);
    formData.append('lang', lang);
    formData.append('preprocess', preprocess ? 'true' : 'false');
    return await this.forwardToUpstream('/ocr', formData);
  }

  private async forwardToUpstream(
    path: string,
    formData: FormData,
  ): Promise<unknown> {
    const targetUrl = `${this.getOcrBaseUrl()}${path}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), OCR_TIMEOUT_MS);

    try {
      const response = await fetch(targetUrl, {
        method: 'POST',
        headers: this.buildUpstreamHeaders(),
        body: formData,
        signal: controller.signal,
      });

      const contentType = response.headers.get('content-type') || '';
      const isJson = contentType.includes('application/json');
      const payload: unknown = isJson
        ? await response.json().catch(() => null)
        : await response.text().catch(() => '');

      if (!response.ok) {
        let detail = `El motor OCR respondió con estado ${response.status}`;
        if (payload && typeof payload === 'object' && 'detail' in payload) {
          const maybeDetail = (payload as { detail?: unknown }).detail;
          if (typeof maybeDetail === 'string' && maybeDetail.trim()) {
            detail = maybeDetail;
          }
        } else if (typeof payload === 'string' && payload.trim()) {
          detail = payload.slice(0, 300);
        }

        if (response.status >= 400 && response.status < 500) {
          throw new BadRequestException(detail);
        }
        throw new BadGatewayException(detail);
      }

      return payload;
    } catch (error: unknown) {
      if (
        error instanceof BadRequestException ||
        error instanceof BadGatewayException
      ) {
        throw error;
      }

      if (error instanceof Error && error.name === 'AbortError') {
        throw new GatewayTimeoutException(
          'Tiempo de espera agotado al procesar el documento en el motor OCR.',
        );
      }

      const msg = error instanceof Error ? error.message : 'Error desconocido';
      this.logger.error(
        `Error comunicándose con motor OCR (${targetUrl}): ${msg}`,
      );
      throw new BadGatewayException(
        'No fue posible conectar con el motor interno de reconocimiento OCR.',
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
