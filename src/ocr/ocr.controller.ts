import {
  Body,
  Controller,
  Post,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { memoryStorage } from 'multer';
import { SupabaseAuthGuard } from '../auth/supabase-auth.guard';
import { OcrService } from './ocr.service';

interface AuthenticatedRequest {
  user?: {
    id?: string;
    email?: string;
  };
}

@Controller('ocr')
@UseGuards(SupabaseAuthGuard)
@Throttle({ default: { ttl: 60_000, limit: 20 } })
export class OcrController {
  constructor(private readonly ocrService: OcrService) {}

  @Post('scan')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: {
        fileSize: 15 * 1024 * 1024, // 15 MB
      },
    }),
  )
  async scanDocument(
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { lang?: string; preprocess?: string },
    @Req() req: AuthenticatedRequest,
  ): Promise<unknown> {
    await this.ocrService.assertFarmaciaRole(req.user?.id ?? '');

    const preprocess =
      body?.preprocess === 'true'
        ? true
        : body?.preprocess === 'false'
          ? false
          : undefined;

    return await this.ocrService.scanDocument(file, {
      lang: body?.lang,
      preprocess,
    });
  }

  @Post('receta')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: {
        fileSize: 15 * 1024 * 1024, // 15 MB
      },
    }),
  )
  async scanReceta(
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { engine?: string },
    @Req() req: AuthenticatedRequest,
  ): Promise<unknown> {
    await this.ocrService.assertFarmaciaRole(req.user?.id ?? '');

    return await this.ocrService.scanReceta(file, {
      engine: body?.engine,
    });
  }
}
