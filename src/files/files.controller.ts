import {
  Controller,
  Post,
  Get,
  Delete,
  Param,
  UseInterceptors,
  UploadedFile,
  Res,
  HttpStatus,
  UseGuards,
  UploadedFiles,
  BadRequestException,
  Req,
  Query,
} from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Response } from 'express';
import { FilesService } from './files.service';
import { SupabaseAuthGuard } from '../auth/supabase-auth.guard';

@Controller('files')
export class FilesController {
  constructor(private readonly filesService: FilesService) {}

  @Post('upload')
  @UseGuards(SupabaseAuthGuard)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      fileFilter: (req, file, cb) => {
        // Validación básica en el interceptor
        const ext = file.originalname
          .toLowerCase()
          .match(/\.(jpg|jpeg|png|gif|pdf|doc|docx)$/);
        if (!ext) {
          return cb(
            new Error('Solo se permiten archivos de imagen y documentos'),
            false,
          );
        }
        cb(null, true);
      },
      limits: {
        fileSize: 10 * 1024 * 1024, // 10MB
      },
    }),
  )
  async uploadFile(@UploadedFile() file: Express.Multer.File) {
    // Validación adicional usando el servicio
    this.filesService.validateFile(file);

    // Generar nombre único para el archivo
    const filename = this.filesService.generateFileName(file.originalname);

    // Subir archivo a MinIO
    const uploadedFilename = await this.filesService.uploadFile(file, filename);

    return {
      success: true,
      message: 'Archivo subido exitosamente',
      data: {
        filename: uploadedFilename,
        originalname: file.originalname,
        size: file.size,
        mimetype: file.mimetype,
        uploadedAt: new Date().toISOString(),
      },
    };
  }

  @Post('boletas')
  @UseGuards(SupabaseAuthGuard)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      fileFilter: (req, file, cb) => {
        // Validación básica en el interceptor para boletas
        const ext = file.originalname
          .toLowerCase()
          .match(/\.(jpg|jpeg|png|pdf)$/);
        if (!ext) {
          return cb(
            new Error(
              'Solo se permiten boletas en formato imagen (JPG, PNG) o PDF',
            ),
            false,
          );
        }
        cb(null, true);
      },
      limits: {
        fileSize: 10 * 1024 * 1024, // 10MB
      },
    }),
  )
  async uploadBoleta(@UploadedFile() file: Express.Multer.File) {
    // Validación estricta usando el servicio
    this.filesService.validateBoleta(file);

    // Generar nombre único para la boleta
    const filename = this.filesService.generateFileName(file.originalname);

    // Subir archivo a MinIO (reutilizamos la lógica de subida ya que el bucket es el mismo)
    // Si se requiriera un bucket diferente, habría que modificar el servicio
    const uploadedFilename = await this.filesService.uploadFile(file, filename);

    return {
      success: true,
      message: 'Boleta subida exitosamente',
      data: {
        filename: uploadedFilename,
        originalname: file.originalname,
        size: file.size,
        mimetype: file.mimetype,
        uploadedAt: new Date().toISOString(),
      },
    };
  }

  @Post('oficios')
  @UseGuards(SupabaseAuthGuard)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      fileFilter: (req, file, cb) => {
        const ext = file.originalname.toLowerCase().match(/\.pdf$/);
        if (!ext) {
          return cb(
            new Error('Solo se permiten archivos PDF para oficios'),
            false,
          );
        }
        cb(null, true);
      },
      limits: {
        fileSize: 10 * 1024 * 1024, // 10MB
      },
    }),
  )
  async uploadOficio(@UploadedFile() file: Express.Multer.File) {
    this.filesService.validateOficio(file);
    const filename = this.filesService.generateFileName(file.originalname);
    const uploadedFilename = await this.filesService.uploadFile(
      file,
      filename,
      'oficios',
    );
    return {
      success: true,
      message: 'Oficio subido exitosamente',
      data: {
        filename: uploadedFilename,
        originalname: file.originalname,
        size: file.size,
        mimetype: file.mimetype,
        uploadedAt: new Date().toISOString(),
      },
    };
  }

  @Post('citas')
  @UseGuards(SupabaseAuthGuard)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      fileFilter: (req, file, cb) => {
        const ext = file.originalname.toLowerCase().match(/\.(xls|xlsx|csv)$/);
        if (!ext) {
          return cb(
            new Error(
              'Solo se permiten archivos Excel (.xls, .xlsx) o CSV (.csv) para citas',
            ),
            false,
          );
        }
        cb(null, true);
      },
      limits: {
        fileSize: 10 * 1024 * 1024, // 10MB
      },
    }),
  )
  async uploadCitas(@UploadedFile() file: Express.Multer.File) {
    this.filesService.validateCitas(file);
    const filename = this.filesService.generateFileName(file.originalname);
    const uploadedFilename = await this.filesService.uploadFile(
      file,
      filename,
      'citas',
    );
    return {
      success: true,
      message: 'Archivo de citas subido exitosamente',
      data: {
        filename: uploadedFilename,
        originalname: file.originalname,
        size: file.size,
        mimetype: file.mimetype,
        uploadedAt: new Date().toISOString(),
      },
    };
  }

  @Post('credenciales')
  @UseGuards(SupabaseAuthGuard)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: {
        fileSize: 10 * 1024 * 1024, // 10MB
      },
    }),
  )
  async uploadCredenciales(@UploadedFile() file: Express.Multer.File) {
    const filename = this.filesService.generateFileName(file.originalname);
    const uploadedFilename = await this.filesService.uploadFile(
      file,
      filename,
      'credenciales',
    );
    return {
      success: true,
      message: 'Archivo de credenciales subido exitosamente',
      data: {
        filename: uploadedFilename,
        originalname: file.originalname,
        size: file.size,
        mimetype: file.mimetype,
        uploadedAt: new Date().toISOString(),
      },
    };
  }

  @Post('funcionarios')
  @UseGuards(SupabaseAuthGuard)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      fileFilter: (req, file, cb) => {
        const ext = file.originalname.toLowerCase().match(/\.(xls|xlsx|csv)$/);
        if (!ext) {
          return cb(
            new Error(
              'Solo se permiten archivos Excel (.xls, .xlsx) o CSV (.csv) para funcionarios',
            ),
            false,
          );
        }
        cb(null, true);
      },
      limits: {
        fileSize: 10 * 1024 * 1024, // 10MB
      },
    }),
  )
  async uploadFuncionarios(@UploadedFile() file: Express.Multer.File) {
    this.filesService.validateFuncionarios(file);
    const filename = this.filesService.generateFileName(file.originalname);
    const uploadedFilename = await this.filesService.uploadFile(
      file,
      filename,
      'funcionarios',
    );
    return {
      success: true,
      message: 'Archivo de funcionarios subido exitosamente',
      data: {
        filename: uploadedFilename,
        originalname: file.originalname,
        size: file.size,
        mimetype: file.mimetype,
        uploadedAt: new Date().toISOString(),
      },
    };
  }

  @Post('process-appointments')
  @UseGuards(SupabaseAuthGuard)
  @UseInterceptors(
    FilesInterceptor('files', 20, {
      storage: memoryStorage(),
      fileFilter: (req, file, cb) => {
        const ext = file.originalname.toLowerCase().match(/\.(xls|xlsx)$/);
        if (!ext) {
          return cb(
            new Error('Solo se permiten archivos Excel (.xls, .xlsx)'),
            false,
          );
        }
        cb(null, true);
      },
    }),
  )
  async processAppointments(
    @UploadedFiles() files: Express.Multer.File[],
    @Res() res: Response,
    @Req() req: any,
    @Query('groupId') groupId?: string,
  ) {
    if (!files || files.length === 0) {
      throw new BadRequestException(
        'No se han proporcionado archivos en el campo "files"',
      );
    }

    const user = req.user;
    if (!user) {
      throw new BadRequestException('Usuario no autenticado');
    }

    // 1. Procesar todos los archivos juntos para obtener el buffer combinado y los conteos individuales
    const {
      buffer: processedBuffer,
      rowCount,
      fileCounts,
    } = await this.filesService.processMultipleAppointmentExcels(files);

    // 2. Guardar el archivo PROCESADO (combinado) en MinIO una sola vez
    const firstFileOriginalName = files[0].originalname;
    const baseName =
      firstFileOriginalName.substring(
        0,
        firstFileOriginalName.lastIndexOf('.'),
      ) || firstFileOriginalName;
    const downloadName =
      files.length > 1
        ? `${baseName}_combinado.xlsx`
        : `${baseName}_procesado.xlsx`;
    const systemFilename = this.filesService.generateFileName(downloadName);

    const storagePath = await this.filesService.uploadFile(
      {
        buffer: processedBuffer,
        size: processedBuffer.length,
        mimetype:
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        originalname: downloadName,
      } as any,
      systemFilename,
      'informes_procesados',
    );

    // 3. Registrar metadatos para cada archivo ORIGINAL, pero apuntando al resultado procesado
    for (let i = 0; i < files.length; i++) {
      const file = files[i];

      await this.filesService.saveReportMetadata({
        nombre_original: downloadName, // Reemplazamos el nombre original por el nombre del resultado
        nombre_sistema: systemFilename,
        tamaño: processedBuffer.length,
        url_path: storagePath,
        filas_procesadas: fileCounts[i] || 0,
        usuario_id: user.id,
        group_id: groupId,
      });
    }

    // 3. Preparar resumen para el frontend (usando el nombre del resultado para ocultar el original)
    const summary = files.map((f, i) => ({
      name: downloadName,
      count: fileCounts[i] || 0,
    }));

    res.set({
      'Content-Type':
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${downloadName}"`,
      'Content-Length': processedBuffer.length.toString(),
      'X-Processed-Summary': JSON.stringify(summary),
      'Access-Control-Expose-Headers':
        'X-Processed-Summary, Content-Disposition',
    });

    res.send(processedBuffer);
  }

  @Post('tickets')
  @UseGuards(SupabaseAuthGuard)
  @UseInterceptors(
    FilesInterceptor('file', 5, {
      storage: memoryStorage(),
      limits: {
        fileSize: 25 * 1024 * 1024, // 25MB
      },
    }),
  )
  async uploadTickets(@UploadedFiles() files: Express.Multer.File[]) {
    if (!files || files.length === 0) {
      return {
        success: false,
        message: 'No se han subido archivos',
      };
    }

    const uploadResults: any[] = [];

    for (const file of files) {
      // Validación usando el servicio
      this.filesService.validateTicket(file);

      // Generar nombre único para el archivo
      const filename = this.filesService.generateFileName(file.originalname);

      // Subir archivo a MinIO en la carpeta 'tickets'
      const uploadedFilename = await this.filesService.uploadFile(
        file,
        filename,
        'tickets',
      );

      uploadResults.push({
        filename: uploadedFilename,
        originalname: file.originalname,
        size: file.size,
        mimetype: file.mimetype,
        uploadedAt: new Date().toISOString(),
      });
    }

    return {
      success: true,
      message: `${files.length} archivo(s) subido(s) exitosamente`,
      data: files.length === 1 ? uploadResults[0] : uploadResults,
    };
  }

  @Post('libro_entrega')
  @UseGuards(SupabaseAuthGuard)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      fileFilter: (req, file, cb) => {
        const ext = file.originalname
          .toLowerCase()
          .match(/\.(jpg|jpeg|png|gif|pdf)$/);
        if (!ext) {
          return cb(
            new Error('Solo se permiten imágenes (JPG, PNG, GIF) o PDF'),
            false,
          );
        }
        cb(null, true);
      },
      limits: {
        fileSize: 10 * 1024 * 1024, // 10MB
      },
    }),
  )
  async uploadLibroEntrega(@UploadedFile() file: Express.Multer.File) {
    this.filesService.validateFile(file);
    const filename = this.filesService.generateFileName(file.originalname);
    const uploadedFilename = await this.filesService.uploadFile(
      file,
      filename,
      'libro_entrega',
    );
    return {
      success: true,
      message: 'Evidencia de libro de entrega subida exitosamente',
      data: {
        filename: uploadedFilename,
        originalname: file.originalname,
        size: file.size,
        mimetype: file.mimetype,
        uploadedAt: new Date().toISOString(),
      },
    };
  }

  @Post('farmacia')
  @UseGuards(SupabaseAuthGuard)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      fileFilter: (req, file, cb) => {
        const ext = file.originalname
          .toLowerCase()
          .match(/\.(jpg|jpeg|png|webp|gif|pdf)$/);
        if (!ext) {
          return cb(
            new Error(
              'Solo se permiten imágenes (JPG, PNG, WEBP, GIF) o PDF para farmacia',
            ),
            false,
          );
        }
        cb(null, true);
      },
      limits: {
        fileSize: 15 * 1024 * 1024, // 15MB
      },
    }),
  )
  async uploadFarmacia(
    @UploadedFile() file: Express.Multer.File,
    @Req() req: { user?: { id?: string } },
  ) {
    await this.filesService.assertFarmaciaRole(req.user?.id ?? '');
    this.filesService.validateFarmacia(file);
    const filename = this.filesService.generateFileName(file.originalname);
    const uploadedFilename = await this.filesService.uploadFile(
      file,
      filename,
      'farmacia',
    );
    return {
      success: true,
      message: 'Documento de farmacia subido exitosamente',
      data: {
        filename: uploadedFilename,
        originalname: file.originalname,
        size: file.size,
        mimetype: file.mimetype,
        uploadedAt: new Date().toISOString(),
      },
    };
  }

  // ─── GESTIÓN DE ALMACENAMIENTO ───────────────────────────────────────────────

  /**
   * GET /files/list?prefix=oficios/
   * Lista todos los archivos en MinIO, opcionalmente filtrados por prefijo.
   * IMPORTANTE: Debe declararse ANTES de las rutas comodín :filename para evitar colisiones.
   */
  @Get('list')
  @UseGuards(SupabaseAuthGuard)
  async listFiles(@Query('prefix') prefix?: string) {
    const files = await this.filesService.listFiles(prefix);
    return {
      success: true,
      data: files,
    };
  }

  /**
   * DELETE /files/:folder/:filename
   * Elimina un archivo físico de MinIO dentro de una subcarpeta (ej. 'oficios/uuid.pdf')
   */
  @Delete(':folder/:filename')
  @UseGuards(SupabaseAuthGuard)
  async deleteFileByFolder(
    @Param('folder') folder: string,
    @Param('filename') filename: string,
    @Res() res: Response,
  ) {
    return this.handleDeleteFile(`${folder}/${filename}`, res);
  }

  /**
   * DELETE /files/:filename
   * Elimina un archivo físico de MinIO (soporta clave directa o URL-encoded).
   */
  @Delete(':filename')
  @UseGuards(SupabaseAuthGuard)
  async deleteFile(@Param('filename') filename: string, @Res() res: Response) {
    const decoded = decodeURIComponent(filename);
    return this.handleDeleteFile(decoded, res);
  }

  private async handleDeleteFile(filePath: string, res: Response) {
    try {
      await this.filesService.deleteFile(filePath);
      res.status(HttpStatus.OK).json({
        success: true,
        message: `Archivo "${filePath}" eliminado correctamente`,
      });
    } catch (error: any) {
      if (
        error?.status === HttpStatus.NOT_FOUND ||
        error?.name === 'NotFoundException'
      ) {
        res.status(HttpStatus.NOT_FOUND).json({
          success: false,
          message: error.message || 'Archivo no encontrado',
        });
      } else {
        res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
          success: false,
          message: 'Error al eliminar el archivo',
        });
      }
    }
  }

  @Get('boletas/:filename')
  @UseGuards(SupabaseAuthGuard)
  async getBoleta(@Param('filename') filename: string, @Res() res: Response) {
    // Reutilizamos la lógica de getFile pero protegido con el guard y en una ruta específica
    return this.getFile(filename, res);
  }

  @Get(':folder/:filename/info')
  @UseGuards(SupabaseAuthGuard)
  async getFileInfoByFolder(
    @Param('folder') folder: string,
    @Param('filename') filename: string,
  ) {
    const fileInfo = await this.filesService.getFileInfo(
      `${folder}/${filename}`,
    );
    return {
      success: true,
      data: fileInfo,
    };
  }

  @Get(':filename/info')
  @UseGuards(SupabaseAuthGuard)
  async getFileInfo(@Param('filename') filename: string) {
    const fileInfo = await this.filesService.getFileInfo(filename);
    return {
      success: true,
      data: fileInfo,
    };
  }

  // Ruta para archivos con subcarpeta: GET /files/oficios/uuid.pdf, /files/citas/uuid.xlsx, etc.
  @Get(':folder/:filename')
  @UseGuards(SupabaseAuthGuard)
  async getFileByFolder(
    @Param('folder') folder: string,
    @Param('filename') filename: string,
    @Res() res: Response,
  ) {
    return this.getFile(`${folder}/${filename}`, res);
  }

  @Get(':filename')
  @UseGuards(SupabaseAuthGuard)
  async getFile(@Param('filename') filename: string, @Res() res: Response) {
    try {
      const fileBuffer = await this.filesService.getFileBuffer(filename);
      const fileInfo = await this.filesService.getFileInfo(filename);
      const mimeType = this.filesService.getMimeType(filename);

      // Sanitizar el nombre del archivo para prevenir header injection
      const safeFilename = (fileInfo.originalName || fileInfo.filename)
        .replace(/[\r\n"]/g, '')
        .substring(0, 255);

      res.set({
        'Content-Type': fileInfo.contentType || mimeType,
        'Content-Disposition': `inline; filename="${safeFilename}"; filename*=UTF-8''${encodeURIComponent(safeFilename)}`,
        'Content-Length': fileInfo.size.toString(),
      });

      res.send(fileBuffer);
    } catch (error) {
      if (error.status === HttpStatus.NOT_FOUND) {
        res.status(HttpStatus.NOT_FOUND).json({
          success: false,
          message: 'Archivo no encontrado',
        });
      } else {
        res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
          success: false,
          message: 'Error al obtener el archivo',
        });
      }
    }
  }
}
