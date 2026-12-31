import { IsInt, IsNumber, IsOptional, IsString, Min } from 'class-validator';

export class ValidateVoucherDto {
  @IsString()
  code!: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  subtotal?: number;

  /** Tổng số lượng sản phẩm trong giỏ; cần cho các mã có điều kiện số sản phẩm. */
  @IsOptional()
  @IsInt()
  @Min(0)
  itemCount?: number;
}
