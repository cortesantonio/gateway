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
import { SupabaseService } from '../auth/supabase.service';

interface UserRoleJoinRow {
  role?: { nombre?: string | null } | Array<{ nombre?: string | null }> | null;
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
const OCR_TIMEOUT_MS = 90_000; // 90s para PDFs multipágina

@Injectable()
export class OcrService {
  private readonly logger = new Logger(OcrService.name);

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
   * Reenvía documento al endpoint /ocr del servidor interno Proxmox.
   */
  async scanDocument(
    file: Express.Multer.File,
    options: { lang?: string; preprocess?: boolean },
  ): Promise<unknown> {
    const validFile = this.validateOcrFile(file);
    const lang = options.lang === 'eng' ? 'eng' : 'spa';

    const formData = new FormData();
    const blob = new Blob([new Uint8Array(validFile.buffer)], {
      type: validFile.mimetype,
    });
    formData.append('file', blob, validFile.originalname || 'documento.png');
    formData.append('lang', lang);

    if (typeof options.preprocess === 'boolean') {
      formData.append('preprocess', options.preprocess ? 'true' : 'false');
    }

    return await this.forwardToUpstream('/ocr', formData);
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
