import {
  Injectable,
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  OnModuleInit,
  HttpStatus,
} from '@nestjs/common';
import { extname } from 'path';
import * as Minio from 'minio';
import { randomUUID } from 'crypto';
import * as cheerio from 'cheerio';
import * as ExcelJS from 'exceljs';
import * as fs from 'fs';
import * as path from 'path';
import { SupabaseService } from '../auth/supabase.service';

@Injectable()
export class FilesService implements OnModuleInit {
  private minioClient: Minio.Client;
  private readonly bucketName = 'files';
  private readonly allowedMimeTypes = [
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/gif',
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    // Excel & CSV
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/csv',
    'application/csv',
    'text/plain', // Some browsers send CSV as text/plain
    // Videos & WebP
    'video/mp4',
    'video/quicktime',
    'video/x-msvideo',
    'video/webm',
    'image/webp',
    'text/plain',
  ];
  private readonly allowedExtensions = [
    '.jpg',
    '.jpeg',
    '.png',
    '.gif',
    '.pdf',
    '.doc',
    '.docx',
    '.xls',
    '.xlsx',
    '.csv',
    '.mp4',
    '.mov',
    '.avi',
    '.webm',
    '.webp',
    '.txt',
  ];
  private readonly blockedDoubleExtensions = [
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
  private readonly maxFileSize = 10 * 1024 * 1024; // 10MB

  constructor(private readonly supabaseService: SupabaseService) {
    const endPoint = process.env.MINIO_ENDPOINT;
    const port = parseInt(process.env.MINIO_PORT || '9000', 10);
    const useSSL = process.env.MINIO_USE_SSL === 'true';
    const accessKey = process.env.MINIO_ACCESS_KEY;
    const secretKey = process.env.MINIO_SECRET_KEY;

    if (!endPoint || !accessKey || !secretKey) {
      throw new Error(
        'Las variables de entorno MINIO_ENDPOINT, MINIO_ACCESS_KEY y MINIO_SECRET_KEY son requeridas',
      );
    }

    this.minioClient = new Minio.Client({
      endPoint,
      port,
      useSSL,
      accessKey,
      secretKey,
    });
  }

  async onModuleInit() {
    // Verificar si el bucket existe, si no, crearlo
    const bucketExists = await this.minioClient.bucketExists(this.bucketName);
    if (!bucketExists) {
      await this.minioClient.makeBucket(this.bucketName, 'us-east-1');
      console.log(`Bucket "${this.bucketName}" creado exitosamente`);
    }
  }

  /**
   * Valida el archivo antes de subirlo
   */
  validateFile(file: Express.Multer.File): void {
    if (!file) {
      throw new BadRequestException('No se ha proporcionado ningún archivo');
    }

    // Validar tamaño
    if (file.size > this.maxFileSize) {
      throw new BadRequestException(
        `El archivo excede el tamaño máximo permitido de ${this.maxFileSize / 1024 / 1024}MB`,
      );
    }

    // Validar extensión
    const normalizedOriginalName = file.originalname.toLowerCase();
    if (this.hasSuspiciousDoubleExtension(normalizedOriginalName)) {
      throw new BadRequestException(
        'Nombre de archivo inválido o contiene extensiones peligrosas',
      );
    }

    const fileExtension = extname(file.originalname).toLowerCase();
    if (!this.allowedExtensions.includes(fileExtension)) {
      throw new BadRequestException(
        `Tipo de archivo no permitido. Extensiones permitidas: ${this.allowedExtensions.join(', ')}`,
      );
    }

    // Validar MIME type
    if (!this.allowedMimeTypes.includes(file.mimetype)) {
      throw new BadRequestException('Tipo MIME no permitido');
    }
  }

  /**
   * Valida exclusivamente oficios (solo PDF)
   */
  validateOficio(file: Express.Multer.File): void {
    if (!file) {
      throw new BadRequestException('No se ha proporcionado ningún archivo');
    }

    if (file.size > this.maxFileSize) {
      throw new BadRequestException(
        `El archivo excede el tamaño máximo permitido de ${this.maxFileSize / 1024 / 1024}MB`,
      );
    }

    const fileExtension = extname(file.originalname).toLowerCase();
    if (fileExtension !== '.pdf') {
      throw new BadRequestException(
        'Solo se permiten archivos PDF para oficios',
      );
    }

    if (file.mimetype !== 'application/pdf') {
      throw new BadRequestException(
        'Tipo MIME inválido. Solo se acepta application/pdf',
      );
    }
  }

  /**
   * Valida archivos de carga masiva de citas (Excel o CSV)
   */
  validateCitas(file: Express.Multer.File): void {
    this._validateSpreadsheet(file, 'citas');
  }

  /**
   * Valida archivos de carga masiva de funcionarios (Excel o CSV)
   */
  validateFuncionarios(file: Express.Multer.File): void {
    this._validateSpreadsheet(file, 'funcionarios');
  }

  /**
   * Lógica común para validar hojas de cálculo (Excel / CSV)
   */
  private _validateSpreadsheet(
    file: Express.Multer.File,
    context: string,
  ): void {
    if (!file) {
      throw new BadRequestException('No se ha proporcionado ningún archivo');
    }

    if (file.size > this.maxFileSize) {
      throw new BadRequestException(
        `El archivo excede el tamaño máximo permitido de ${this.maxFileSize / 1024 / 1024}MB`,
      );
    }

    const allowedSpreadsheetExtensions = ['.xls', '.xlsx', '.csv'];
    const fileExtension = extname(file.originalname).toLowerCase();

    if (!allowedSpreadsheetExtensions.includes(fileExtension)) {
      throw new BadRequestException(
        `Tipo de archivo no permitido para ${context}. Solo se permiten archivos Excel (.xls, .xlsx) y CSV (.csv).`,
      );
    }

    const allowedSpreadsheetMimeTypes = [
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'text/csv',
      'application/csv',
      'text/plain', // Some browsers/OS send CSV as text/plain
    ];

    if (!allowedSpreadsheetMimeTypes.includes(file.mimetype)) {
      throw new BadRequestException(
        `Formato de archivo inválido para ${context}. MIME type no permitido: ${file.mimetype}`,
      );
    }
  }

  /**
   * Valida exclusivamente boletas (solo PDF e imágenes)
   */
  validateBoleta(file: Express.Multer.File): void {
    if (!file) {
      throw new BadRequestException('No se ha proporcionado ningún archivo');
    }

    // Validar tamaño
    if (file.size > this.maxFileSize) {
      throw new BadRequestException(
        `El archivo excede el tamaño máximo permitido de ${this.maxFileSize / 1024 / 1024}MB`,
      );
    }

    // Validar extensión estricta
    const allowedBoletaExtensions = ['.jpg', '.jpeg', '.png', '.pdf'];
    const fileExtension = extname(file.originalname).toLowerCase();

    if (!allowedBoletaExtensions.includes(fileExtension)) {
      throw new BadRequestException(
        `Tipo de archivo no permitido para boletas. Solo se permiten imágenes (JPG, PNG) y PDF.`,
      );
    }

    // Validar MIME type estricto
    const allowedBoletaMimeTypes = [
      'image/jpeg',
      'image/jpg',
      'image/png',
      'application/pdf',
    ];

    if (!allowedBoletaMimeTypes.includes(file.mimetype)) {
      throw new BadRequestException('Formato de archivo inválido para boleta');
    }
  }

  /**
   * Valida recetas médicas y documentos clínicos de farmacia (PDF e imágenes, hasta 15MB)
   */
  validateFarmacia(file: Express.Multer.File): void {
    if (!file) {
      throw new BadRequestException('No se ha proporcionado ningún archivo');
    }

    const maxFarmaciaSize = 15 * 1024 * 1024; // 15MB
    if (file.size > maxFarmaciaSize) {
      throw new BadRequestException(
        'El archivo excede el tamaño máximo permitido para farmacia de 15MB',
      );
    }

    const normalizedOriginalName = file.originalname.toLowerCase();
    if (this.hasSuspiciousDoubleExtension(normalizedOriginalName)) {
      throw new BadRequestException(
        'Nombre de archivo inválido o contiene extensiones peligrosas',
      );
    }

    const allowedFarmaciaExtensions = [
      '.jpg',
      '.jpeg',
      '.png',
      '.webp',
      '.gif',
      '.pdf',
    ];
    const fileExtension = extname(file.originalname).toLowerCase();

    if (!allowedFarmaciaExtensions.includes(fileExtension)) {
      throw new BadRequestException(
        'Tipo de archivo no permitido para farmacia. Solo se permiten imágenes (JPG, PNG, WEBP, GIF) y PDF.',
      );
    }

    const allowedFarmaciaMimeTypes = [
      'image/jpeg',
      'image/jpg',
      'image/png',
      'image/webp',
      'image/gif',
      'application/pdf',
    ];

    if (!allowedFarmaciaMimeTypes.includes(file.mimetype)) {
      throw new BadRequestException(
        `Formato de archivo inválido para farmacia: ${file.mimetype}`,
      );
    }
  }

  /**
   * Verifica que el usuario autenticado posea rol de Farmacia o Administrador del Sistema
   */
  async assertFarmaciaRole(userId: string): Promise<void> {
    if (!userId) {
      throw new ForbiddenException('Usuario no identificado');
    }

    const { data, error } = await this.supabaseService
      .getAdminClient()
      .from('user_role')
      .select('role:role_id(nombre)')
      .eq('user_id', userId);

    if (error) {
      throw new ForbiddenException(
        'No se pudieron verificar los permisos del usuario',
      );
    }

    const allowedRoles = new Set([
      'Farmacia',
      'Administrador de Farmacia',
      'Administrador del Sistema',
    ]);

    const rows = (data ?? []) as unknown as Array<{
      role?:
        | { nombre?: string | null }
        | Array<{ nombre?: string | null }>
        | null;
    }>;

    const authorized = rows.some((row) => {
      if (Array.isArray(row.role)) {
        return row.role.some((r) =>
          Boolean(r?.nombre && allowedRoles.has(r.nombre)),
        );
      }
      return Boolean(row.role?.nombre && allowedRoles.has(row.role.nombre));
    });

    if (!authorized) {
      throw new ForbiddenException(
        'No tienes permisos del rol Farmacia para subir documentos en este módulo',
      );
    }
  }

  /**
   * Valida archivos de evidencia para tickets (Documentos, Fotos, Videos, etc)
   * Límite: 25MB
   */
  validateTicket(file: Express.Multer.File): void {
    if (!file) {
      throw new BadRequestException('No se ha proporcionado ningún archivo');
    }

    const maxTicketSize = 25 * 1024 * 1024; // 25MB

    // Validar tamaño
    if (file.size > maxTicketSize) {
      throw new BadRequestException(
        `El archivo excede el tamaño máximo permitido para tickets de 25MB`,
      );
    }

    // Validar extensión
    const normalizedOriginalName = file.originalname.toLowerCase();
    if (this.hasSuspiciousDoubleExtension(normalizedOriginalName)) {
      throw new BadRequestException(
        'Nombre de archivo inválido o contiene extensiones peligrosas',
      );
    }

    const fileExtension = extname(file.originalname).toLowerCase();
    if (!this.allowedExtensions.includes(fileExtension)) {
      throw new BadRequestException(
        `Tipo de archivo no permitido para tickets. Extensiones permitidas: ${this.allowedExtensions.join(', ')}`,
      );
    }

    // Validar MIME type
    if (!this.allowedMimeTypes.includes(file.mimetype)) {
      throw new BadRequestException(
        `Tipo MIME no permitido para tickets: ${file.mimetype}`,
      );
    }
  }

  /**
   * Genera un nombre único para el archivo
   */
  generateFileName(originalName: string): string {
    const fileExtension = extname(originalName).toLowerCase();
    return `${randomUUID()}${fileExtension}`;
  }

  /**
   * Normaliza y sanitiza el nombre del archivo (o ruta) para evitar path traversal.
   * Permite separadores '/' para admitir rutas con capetas (ej. 'oficios/uuid.pdf').
   */
  private sanitizeFilename(filename: string): string {
    // Normalizar: reemplazar \\ por /, luego dividir en segmentos
    const segments = filename.replace(/\\/g, '/').split('/');

    const sanitized = segments
      .map((seg) => seg.replace(/\.\./g, '').replace(/[\\]/g, '').trim()) // eliminar .. y backslashes por segmento
      .filter((seg) => seg.length > 0)
      .join('/');

    if (!sanitized) {
      throw new BadRequestException('Nombre de archivo inválido');
    }

    return sanitized;
  }

  /**
   * Sube un archivo a MinIO.
   * @param folder  Carpeta opcional (prefijo) dentro del bucket, ej. 'oficios', 'citas', 'funcionarios'.
   *                Si se omite, el archivo se almacena en la raíz del bucket.
   * @returns       La clave completa con la que se almacena en MinIO (incluye carpeta si se especificó).
   */
  async uploadFile(
    file: Express.Multer.File,
    filename: string,
    folder?: string,
  ): Promise<string> {
    try {
      const sanitizedFilename = this.sanitizeFilename(filename);
      // Construir la clave MinIO: 'folder/filename' o simplemente 'filename'
      const key = folder ? `${folder}/${sanitizedFilename}` : sanitizedFilename;

      await this.minioClient.putObject(
        this.bucketName,
        key,
        file.buffer,
        file.size,
        {
          'Content-Type': file.mimetype,
          'Original-Name': encodeURIComponent(file.originalname),
          'X-Amz-Acl': 'private',
        },
      );

      return key; // Retorna la clave completa (con carpeta si aplica)
    } catch (error) {
      throw new BadRequestException(
        `Error al subir el archivo: ${error.message}`,
      );
    }
  }

  /**
   * Verifica si un archivo existe
   */
  async fileExists(filename: string): Promise<boolean> {
    try {
      const sanitizedFilename = this.sanitizeFilename(filename);
      await this.minioClient.statObject(this.bucketName, sanitizedFilename);
      return true;
    } catch (error) {
      return false;
    }
  }

  /**
   * Obtiene información del archivo
   */
  async getFileInfo(filename: string) {
    try {
      const sanitizedFilename = this.sanitizeFilename(filename);
      const stat = await this.minioClient.statObject(
        this.bucketName,
        sanitizedFilename,
      );

      const originalNameEncoded =
        stat.metaData['original-name'] || sanitizedFilename;
      let originalName = originalNameEncoded;
      try {
        originalName = decodeURIComponent(originalNameEncoded);
      } catch (e) {
        // Si falla la decodificación, usamos el valor tal cual (compatibilidad hacia atrás)
        originalName = originalNameEncoded;
      }

      return {
        filename: sanitizedFilename,
        size: stat.size,
        contentType:
          stat.metaData['content-type'] || this.getMimeType(sanitizedFilename),
        originalName: originalName,
        lastModified: stat.lastModified,
        etag: stat.etag,
      };
    } catch (error) {
      if (
        error.code === 'NotFound' ||
        error.message?.includes('does not exist')
      ) {
        throw new NotFoundException('Archivo no encontrado');
      }
      throw new NotFoundException(
        `Error al obtener información del archivo: ${error.message}`,
      );
    }
  }

  /**
   * Obtiene el contenido del archivo como buffer
   */
  async getFileBuffer(filename: string): Promise<Buffer> {
    try {
      const sanitizedFilename = this.sanitizeFilename(filename);
      const chunks: Buffer[] = [];

      const dataStream = await this.minioClient.getObject(
        this.bucketName,
        sanitizedFilename,
      );

      return new Promise((resolve, reject) => {
        dataStream.on('data', (chunk) => {
          chunks.push(chunk);
        });

        dataStream.on('end', () => {
          resolve(Buffer.concat(chunks));
        });

        dataStream.on('error', (err: any) => {
          if (
            err?.code === 'NotFound' ||
            err?.message?.includes('does not exist')
          ) {
            reject(new NotFoundException('Archivo no encontrado'));
          } else {
            reject(
              new NotFoundException(
                `Error al obtener el archivo: ${err?.message || 'Error desconocido'}`,
              ),
            );
          }
        });
      });
    } catch (error: any) {
      if (
        error?.status === HttpStatus.NOT_FOUND ||
        error instanceof NotFoundException
      ) {
        throw error;
      }
      throw new NotFoundException(
        `Error al obtener el archivo: ${error?.message || 'Error desconocido'}`,
      );
    }
  }

  /**
   * Obtiene el contenido del archivo como stream (ideal para devolverlo como blob)
   */
  async getFileStream(filename: string): Promise<NodeJS.ReadableStream> {
    try {
      const sanitizedFilename = this.sanitizeFilename(filename);
      return await this.minioClient.getObject(
        this.bucketName,
        sanitizedFilename,
      );
    } catch (error: any) {
      if (
        error?.code === 'NotFound' ||
        error?.status === HttpStatus.NOT_FOUND
      ) {
        throw new NotFoundException('Archivo no encontrado');
      }
      throw new NotFoundException(
        `Error al obtener el archivo: ${error?.message || 'Error desconocido'}`,
      );
    }
  }

  /**
   * Lista objetos del bucket MinIO, opcionalmente filtrados por prefijo.
   * @param prefix  Prefijo/carpeta opcional, ej. 'oficios/', 'tickets/'
   */
  async listFiles(
    prefix?: string,
  ): Promise<
    { filename: string; size: number; lastModified: string; mimetype: string }[]
  > {
    return new Promise((resolve, reject) => {
      const results: {
        filename: string;
        size: number;
        lastModified: string;
        mimetype: string;
      }[] = [];
      const stream = this.minioClient.listObjects(
        this.bucketName,
        prefix || '',
        true,
      );
      stream.on('data', (obj) => {
        results.push({
          filename: obj.name ?? '',
          size: obj.size ?? 0,
          lastModified: obj.lastModified
            ? new Date(obj.lastModified).toISOString()
            : '',
          mimetype: this.getMimeType(obj.name ?? ''),
        });
      });
      stream.on('end', () => resolve(results));
      stream.on('error', (err) => reject(err));
    });
  }

  /**
   * Elimina un objeto del bucket MinIO.
   * @param filename  Clave del objeto a eliminar (ej. 'oficios/uuid.pdf')
   */
  async deleteFile(filename: string): Promise<void> {
    const sanitized = this.sanitizeFilename(filename);
    try {
      await this.minioClient.removeObject(this.bucketName, sanitized);
    } catch (error: any) {
      if (
        error?.code === 'NoSuchKey' ||
        error?.message?.includes('does not exist')
      ) {
        throw new NotFoundException(`Archivo no encontrado: ${sanitized}`);
      }
      throw new BadRequestException(
        `Error al eliminar el archivo: ${error?.message}`,
      );
    }
  }

  /**
   * Genera un enlace prefirmado con expiración corta para realizar descargas seguras
   */
  async generatePresignedUrl(
    filename: string,
    expirySeconds = 60,
  ): Promise<string> {
    try {
      if (expirySeconds <= 0 || expirySeconds > 24 * 60 * 60) {
        throw new BadRequestException(
          'El tiempo de expiración debe estar entre 1 segundo y 24 horas',
        );
      }

      const sanitizedFilename = this.sanitizeFilename(filename);
      return await this.minioClient.presignedGetObject(
        this.bucketName,
        sanitizedFilename,
        expirySeconds,
      );
    } catch (error: any) {
      if (error instanceof BadRequestException) {
        throw error;
      }
      if (error?.code === 'NotFound') {
        throw new NotFoundException('Archivo no encontrado');
      }
      throw new NotFoundException(
        `Error al generar el enlace seguro: ${error?.message || 'Error desconocido'}`,
      );
    }
  }

  /**
   * Obtiene el MIME type del archivo basado en su extensión
   */
  getMimeType(filename: string): string {
    const ext = extname(filename).toLowerCase();
    const mimeTypes: Record<string, string> = {
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.gif': 'image/gif',
      '.pdf': 'application/pdf',
      '.doc': 'application/msword',
      '.docx':
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      '.xls': 'application/vnd.ms-excel',
      '.xlsx':
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      '.csv': 'text/csv',
      '.mp4': 'video/mp4',
      '.mov': 'video/quicktime',
      '.avi': 'video/x-msvideo',
      '.webm': 'video/webm',
      '.webp': 'image/webp',
      '.txt': 'text/plain',
    };
    return mimeTypes[ext] || 'application/octet-stream';
  }

  /**
   * Procesa múltiples archivos XLS (HTML) de citas y los combina en una única plantilla XLSX
   */
  async processMultipleAppointmentExcels(
    files: Express.Multer.File[],
  ): Promise<{ buffer: Buffer; rowCount: number; fileCounts: number[] }> {
    const allAppointments: any[] = [];
    const fileCounts: number[] = [];

    for (const file of files) {
      const appointmentsInThisFile = this.extractLegacyAppointmentsFromBuffer(
        file.buffer,
      );
      allAppointments.push(...appointmentsInThisFile);
      fileCounts.push(appointmentsInThisFile.length);
    }

    if (allAppointments.length === 0) {
      throw new BadRequestException(
        'No se encontraron citas en los archivos proporcionados',
      );
    }

    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('Citas Combinadas');

    const headers = [
      'Fecha',
      'Hora',
      'Prestacion',
      'Profesional',
      'Tipo',
      'Nombre',
      'Telefono',
      'Email',
      'Indicaciones',
      'Establecimiento',
      'Nota',
    ];
    worksheet.addRow(headers);
    worksheet.getRow(1).font = { bold: true };

    allAppointments.forEach((app) => {
      const row = worksheet.addRow([]);
      row.getCell(1).value = app.fecha;
      row.getCell(2).value = app.hora;
      row.getCell(3).value = '';
      row.getCell(4).value = app.profesional;
      row.getCell(5).value = '';
      row.getCell(6).value = app.nombre;
      row.getCell(7).value = app.telefono;
      row.getCell(8).value = '';
      row.getCell(9).value = '';
      row.getCell(10).value = '';
      row.getCell(11).value = app.ficha ? `Ficha: ${app.ficha}` : '';
      row.commit();
    });

    worksheet.columns.forEach((column) => {
      column.width = 20;
    });

    const outputBuffer = Buffer.from(await workbook.xlsx.writeBuffer());
    return {
      buffer: outputBuffer,
      rowCount: allAppointments.length,
      fileCounts: fileCounts,
    };
  }

  /**
   * Procesa un archivo XLS (HTML) de citas y completa la plantilla XLSX
   */
  async processAppointmentExcel(
    buffer: Buffer,
  ): Promise<{ buffer: Buffer; rowCount: number }> {
    const appointments = this.extractLegacyAppointmentsFromBuffer(buffer);

    if (appointments.length === 0) {
      throw new BadRequestException(
        'No se encontraron citas en el archivo proporcionado',
      );
    }

    if (appointments.length === 0) {
      throw new BadRequestException(
        'No se encontraron citas en el archivo proporcionado',
      );
    }

    // Crear un nuevo libro de Excel (limpio)
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('Citas');

    // Definir encabezados idénticos a la plantilla original para facilitar copy-paste
    const headers = [
      'Fecha',
      'Hora',
      'Prestacion',
      'Profesional',
      'Tipo',
      'Nombre',
      'Telefono',
      'Email',
      'Indicaciones',
      'Establecimiento',
      'Nota',
    ];
    worksheet.addRow(headers);
    worksheet.getRow(1).font = { bold: true };

    // Añadir los datos en sus columnas correspondientes
    appointments.forEach((app) => {
      const row = worksheet.addRow([]);
      row.getCell(1).value = app.fecha;
      row.getCell(2).value = app.hora;
      row.getCell(3).value = '';
      row.getCell(4).value = app.profesional;
      row.getCell(5).value = ''; // Tipo (eliminado por petición, pero mantenemos la columna)
      row.getCell(6).value = app.nombre;
      row.getCell(7).value = app.telefono;
      row.getCell(8).value = ''; // Email
      row.getCell(9).value = ''; // Indicaciones
      row.getCell(10).value = ''; // Establecimiento (eliminado por petición, columna vacía)
      row.getCell(11).value = app.ficha ? `Ficha: ${app.ficha}` : '';
      row.commit();
    });

    // Ajustar ancho de columnas automáticamente
    worksheet.columns.forEach((column) => {
      column.width = 20;
    });

    // Devolver el buffer del archivo generado y la cantidad de filas
    const outputBuffer = Buffer.from(await workbook.xlsx.writeBuffer());
    return {
      buffer: outputBuffer,
      rowCount: appointments.length,
    };
  }

  /**
   * Guarda los metadatos de un reporte procesado en Supabase
   */
  async saveReportMetadata(data: {
    nombre_original: string;
    nombre_sistema: string;
    tamaño: number;
    url_path: string;
    filas_procesadas: number;
    usuario_id: string;
    group_id?: string;
    tipo_reporte?: string;
  }) {
    const { error } = await this.supabaseService
      .getAdminClient()
      .from('informe_box_medico_procesados')
      .insert({
        nombre_original: data.nombre_original,
        nombre_sistema: data.nombre_sistema,
        tamaño: data.tamaño,
        url_path: data.url_path,
        filas_procesadas: data.filas_procesadas,
        usuario_id: data.usuario_id,
        group_id: data.group_id,
        tipo_reporte: data.tipo_reporte || 'citas_legacy',
      });

    if (error) {
      throw new Error(
        `Error al guardar metadatos del reporte: ${error.message}`,
      );
    }
  }

  /**
   * Extrae citas de un buffer de archivo XLS (HTML) legacy de Sismaule
   */
  private extractLegacyAppointmentsFromBuffer(buffer: Buffer): any[] {
    const $ = cheerio.load(buffer.toString('latin1'));
    const appointments: any[] = [];
    const tables = $('table');

    let currentEstablishment = '';
    let currentProfessional = '';
    let currentUnit = '';

    tables.each((i, table) => {
      const rows = $(table).find('tr');
      const firstRowText = rows.first().text().toLowerCase();

      // Identificamos la tabla principal por su estructura ("Recurso" o "Unidad") en lugar del nombre del establecimiento
      // Esto permite que funcione con cualquier centro (Hospital, CESFAM, CECOSF, Posta, etc.)
      const isHeaderTable =
        rows.length >= 4 &&
        (rows
          .eq(3)
          .find('td')
          .first()
          .text()
          .trim()
          .toLowerCase()
          .includes('recurso') ||
          rows
            .eq(2)
            .find('td')
            .first()
            .text()
            .trim()
            .toLowerCase()
            .includes('unidad'));

      if (isHeaderTable) {
        currentEstablishment = rows.eq(0).find('td').first().text().trim();
        currentUnit = rows.eq(2).find('td').eq(1).text().trim();
        currentProfessional = rows.eq(3).find('td').eq(1).text().trim();
        currentProfessional = currentProfessional.replace(/^\d+\s+/, '').trim();
      } else if (rows.length > 3 && rows.eq(1).text().includes('Hora')) {
        rows.each((j, row) => {
          const cells = $(row).find('td');
          if (cells.length >= 12) {
            let offset = 0;
            let horaAten = cells.eq(0).text().trim();

            if (!/\d{2}\/\d{2}\/\d{4}/.test(horaAten)) {
              const altHoraAten = cells.eq(1).text().trim();
              if (/\d{2}\/\d{2}\/\d{4}/.test(altHoraAten)) {
                horaAten = altHoraAten;
                offset = 1;
              } else {
                return;
              }
            }

            const [fecha, hora] = horaAten.split(' ');
            const ficha = cells
              .eq(1 + offset)
              .text()
              .replace(/_+/g, ' ')
              .trim();
            const nombre = cells
              .eq(2 + offset)
              .text()
              .replace(/_+/g, ' ')
              .trim();
            const prestacionRaw =
              cells
                .eq(11 + offset)
                .text()
                .trim() ||
              cells
                .eq(9 + offset)
                .text()
                .trim();
            const prestacion = prestacionRaw.replace(/_+/g, ' ').trim();
            const celular = cells
              .eq(13 + offset)
              .text()
              .replace(/_+/g, ' ')
              .trim();
            const redFija = cells
              .eq(14 + offset)
              .text()
              .replace(/_+/g, ' ')
              .trim();
            const telefono = celular || redFija;
            const extraData = cells
              .eq(12 + offset)
              .text()
              .trim();
            const rutMatch = extraData.match(/\d{1,2}\.\d{3}\.\d{3}-[\dkK]/);
            const rut = rutMatch ? rutMatch[0] : '';

            appointments.push({
              fecha,
              hora,
              prestacion,
              profesional: currentProfessional,
              tipo: currentUnit,
              nombre,
              telefono,
              establecimiento: currentEstablishment,
              ficha: rut ? `${ficha} (RUT: ${rut})` : ficha,
            });
          }
        });
      }
    });

    return appointments;
  }

  private hasSuspiciousDoubleExtension(filename: string): boolean {
    const sanitizedName = filename.toLowerCase().replace(/\s+/g, '');

    if (
      this.blockedDoubleExtensions.some((ext) =>
        sanitizedName.includes(`${ext}.`),
      )
    ) {
      return true;
    }

    const allowedPattern = new RegExp(
      `\\.(${this.allowedExtensions
        .map((ext) => ext.replace('.', ''))
        .join(
          '|',
        )})\\.(${this.allowedExtensions.map((ext) => ext.replace('.', '')).join('|')})$`,
    );

    return allowedPattern.test(sanitizedName);
  }
}
