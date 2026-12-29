import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';
import { CreateCourseDto } from './dto/create-course.dto';
import { UpdateCourseDto } from './dto/update-course.dto';
import { StorageService } from '../storage/storage.service';

@Injectable()
export class CoursesService {
  constructor(
  private prisma: PrismaService,
  private readonly storageService: StorageService,
) {}

  create(createCourseDto: CreateCourseDto) {
    return this.prisma.courses
      .create({
        data: createCourseDto,
      })
      .catch(playProductIdTaken);
  }

async findAll() {
  const courses = await this.prisma.courses.findMany();

  return Promise.all(
    courses.map(async (course) => ({
      ...course,
      thumbnail_url: await this.storageService.createSignedImageUrl(
        course.thumbnail_url,
      ),
    })),
  );
}


async findOne(id: bigint) {
  const course = await this.prisma.courses.findUnique({
    where: { id },
  });

  if (!course) {
    return null;
  }

  return {
    ...course,
    thumbnail_url: await this.storageService.createSignedImageUrl(
      course.thumbnail_url,
    ),
  };
}


  update(id: bigint, updateCourseDto: UpdateCourseDto) {
    return this.prisma.courses
      .update({
        where: { id },
        data: updateCourseDto,
      })
      .catch(playProductIdTaken);
  }

  async bulkUpdate(
  ids: string[],
  data: UpdateCourseDto,
) {
  const succeeded: string[] = [];
  const failed: { id: string; reason: string }[] = [];

  for (const id of ids) {
    try {
      await this.prisma.courses.update({
        where: { id: BigInt(id) },
        data,
      });

      succeeded.push(id);
    } catch (error) {
      failed.push({
        id,
        reason: 'Course not found or update failed',
      });
    }
  }

  return {
    succeeded,
    failed,
  };
}

  remove(id: bigint) {
    return this.prisma.courses.delete({
      where: { id },
    });
  }
}

/**
 * A Google Play product ID can sell only one course (unique in the database).
 * Turns that clash into a clear 409 for the admin instead of a server error;
 * every other error is passed on unchanged.
 */
function playProductIdTaken(error: unknown): never {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002' &&
    JSON.stringify(error.meta?.target ?? '').includes('play_product_id')
  ) {
    throw new ConflictException('This Play product ID is already used by another course');
  }
  throw error;
}
