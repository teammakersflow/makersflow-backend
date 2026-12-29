import { Test, TestingModule } from '@nestjs/testing';
import { CoursesService } from './courses.service';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';

describe('CoursesService', () => {
  let service: CoursesService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CoursesService,
        {
          provide: PrismaService,
          useValue: {},
        },
        {
          provide: StorageService,
          useValue: {},
        },
      ],
    }).compile();

    service = module.get<CoursesService>(CoursesService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
describe('CoursesService: Play product ID clash', () => {
  const { ConflictException } = jest.requireActual('@nestjs/common');
  const { Prisma } = jest.requireActual('@prisma/client');
  const clash = (target: unknown) =>
    new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: 'test',
      meta: { target },
    });

  it('answers 409 when another course already has the Play product ID', async () => {
    const prisma: any = {
      courses: {
        update: jest.fn().mockRejectedValue(clash(['play_product_id'])),
        create: jest.fn().mockRejectedValue(clash('courses_play_product_id_key')),
      },
    };
    const { CoursesService: Svc } = jest.requireActual('./courses.service');
    const svc = new Svc(prisma, {} as any);
    await expect(svc.update(BigInt(1), { play_product_id: 'course_x' })).rejects.toBeInstanceOf(ConflictException);
    await expect(svc.create({ title: 'T', play_product_id: 'course_x' })).rejects.toBeInstanceOf(ConflictException);
  });

  it('passes every other error on unchanged', async () => {
    const other = new Error('database down');
    const prisma: any = { courses: { update: jest.fn().mockRejectedValue(other) } };
    const { CoursesService: Svc } = jest.requireActual('./courses.service');
    const svc = new Svc(prisma, {} as any);
    await expect(svc.update(BigInt(1), { title: 'x' })).rejects.toBe(other);
  });
});
