import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { AdminKeyGuard } from '../auth/admin-key.guard';
import { VouchersService } from '../vouchers/vouchers.service';
import { CreateVoucherDto, UpdateVoucherDto } from '../vouchers/dto/voucher.dto';

@UseGuards(AdminKeyGuard)
@Controller('admin/vouchers')
export class AdminVouchersController {
  constructor(private readonly vouchersService: VouchersService) {}

  /** Mọi voucher, gồm cả mã riêng tư, đã tắt và hết hạn. */
  @Get()
  list() {
    return this.vouchersService.findAll();
  }

  @Post()
  create(@Body() dto: CreateVoucherDto) {
    return this.vouchersService.create(dto);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateVoucherDto) {
    return this.vouchersService.update(id, dto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.vouchersService.remove(id);
  }
}
