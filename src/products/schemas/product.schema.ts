import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ _id: false })
export class ProductColor {
  @Prop({ required: true })
  name!: string;

  @Prop({ required: true })
  code!: string;
}

@Schema({ _id: false })
export class ProductSize {
  @Prop({ required: true })
  size!: string;

  @Prop({ default: true })
  available!: boolean;
}

@Schema({
  timestamps: true,
  collection: 'products',
  // `collection` and `isNew` are product fields; Mongoose reserves those names as paths.
  suppressReservedKeysWarning: true,
})
export class Product {
  @Prop({ required: true, unique: true })
  productId!: string;

  @Prop({ required: true, unique: true, index: true })
  slug!: string;

  @Prop({ required: true })
  sku!: string;

  @Prop({ required: true })
  title!: string;

  @Prop()
  categorySlug?: string;

  @Prop({ required: true })
  collection!: string;

  @Prop({ required: true })
  price!: number;

  @Prop()
  originalPrice?: number;

  @Prop({ default: 0 })
  rating!: number;

  @Prop({ default: 0 })
  reviews!: number;

  @Prop({ default: 0 })
  sold!: number;

  @Prop({ required: true })
  image!: string;

  @Prop({ type: [String], default: [] })
  images!: string[];

  @Prop({ type: [ProductColor], default: [] })
  colors!: ProductColor[];

  @Prop({ type: [ProductSize], default: [] })
  sizes!: ProductSize[];

  @Prop({ required: true })
  description!: string;

  @Prop({ default: '' })
  material!: string;

  @Prop({ default: '' })
  origin!: string;

  @Prop()
  lining?: string;

  @Prop()
  fit?: string;

  @Prop()
  modelHeight?: string;

  @Prop({ default: true })
  inStock!: boolean;

  @Prop({ default: false })
  isSale!: boolean;

  /** Bắt đầu giảm giá — nếu null thì áp dụng ngay khi isSale */
  @Prop({ type: Date, default: null })
  saleStartsAt!: Date | null;

  /** Kết thúc sale — hết giờ API trả giá gốc (originalPrice) */
  @Prop({ type: Date, default: null })
  saleEndsAt!: Date | null;

  @Prop({ default: false })
  isNew!: boolean;

  /** Số lượng còn trong kho. Mặc định 500 cho mỗi sản phẩm. */
  @Prop({ default: 500, min: 0 })
  stock!: number;

  /** Ghim lên đầu: đứng trước mọi sản phẩm khác ở thứ tự mặc định và trên thanh treo trang chủ. */
  @Prop({ default: false })
  pinned!: boolean;

  /** Bảng size cho tư vấn AI / PDP */
  @Prop()
  sizeChartId?: string;

  /** Ảnh flat/ghost mannequin — dùng virtual try-on (phase 3) */
  @Prop()
  tryOnImage?: string;
}

export type ProductDocument = HydratedDocument<Product>;
export const ProductSchema = SchemaFactory.createForClass(Product);
