import { SEED_PRODUCTS } from '../data/seedCatalog';
import type { Product } from '../types/setara';

interface CoreProductDto {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  price_idr: number;
  is_available: boolean;
}

interface CoreProductListResponse {
  data: CoreProductDto[];
}

function normalizeKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function findSeedMetadata(product: CoreProductDto): Product | undefined {
  const productName = normalizeKey(product.name);
  const sku = normalizeKey(product.sku);

  return SEED_PRODUCTS.find((seed) => {
    const candidates = [seed.name, seed.shortName, ...seed.aliases].map(normalizeKey);
    return candidates.includes(productName) || candidates.includes(sku);
  });
}

function mapCoreProduct(dto: CoreProductDto): Product {
  const metadata = findSeedMetadata(dto);
  const price = Number(dto.price_idr);

  if (!dto.id || !dto.name || !Number.isSafeInteger(price) || price < 0) {
    throw new Error('Backend mengirim data produk dengan format yang tidak valid.');
  }

  return {
    id: dto.id,
    name: dto.name,
    shortName: metadata?.shortName ?? dto.name,
    category: metadata?.category ?? 'coffee',
    basePrice: price,
    description: dto.description ?? metadata?.description ?? '',
    available: Boolean(dto.is_available),
    imageUrl: metadata?.imageUrl,
    fallbackTone: metadata?.fallbackTone ?? 'espresso',
    aliases: metadata?.aliases ?? [dto.name.toLowerCase()],
    // Modifier masih berupa metadata UI; harga final tetap ditentukan Core API.
    optionGroups: metadata?.optionGroups ?? [],
  };
}

/** Mengambil katalog resmi dari Core API; endpoint GET products tidak memerlukan token. */
export async function fetchCoreCatalogProducts(
  coreApiBaseUrl: string
): Promise<Product[]> {
  const baseUrl = coreApiBaseUrl.trim().replace(/\/+$/, '');
  if (!baseUrl) throw new Error('NEXT_PUBLIC_CORE_API_URL belum dikonfigurasi.');

  const controller = new AbortController();
  const timeout = globalThis.setTimeout(() => controller.abort(), 10_000);

  try {
    const response = await fetch(`${baseUrl}/api/v1/products`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`Core API gagal mengambil katalog (HTTP ${response.status}).`);
    }

    const payload = (await response.json()) as CoreProductListResponse;
    if (!payload || !Array.isArray(payload.data)) {
      throw new Error('Format response katalog Core API tidak sesuai.');
    }

    return payload.data.map(mapCoreProduct);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error('Core API tidak merespons saat mengambil katalog.');
    }
    throw error;
  } finally {
    globalThis.clearTimeout(timeout);
  }
}
