'use client';

import { useState } from 'react';
import Image from 'next/image';
import { Coffee, Cookie, CupSoda } from 'lucide-react';
import { Product } from '../types/setara';
import { cn } from '../utils/format';

interface ProductImageProps {
  product: Product;
  className?: string;
}

export function ProductImage({ product, className }: ProductImageProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const imgFailed = Boolean(product.imageUrl && failedUrl === product.imageUrl);

  if (product.imageUrl && !imgFailed) {
    return (
      <div
        className={cn(
          'relative overflow-hidden border-b-2 border-ink bg-surface-subtle',
          className
        )}
      >
        <Image
          src={product.imageUrl}
          alt={`Foto ${product.name}`}
          fill
          sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
          onError={() => setFailedUrl(product.imageUrl ?? null)}
          className="object-cover transition-transform duration-200 group-hover:scale-[1.03]"
        />
      </div>
    );
  }

  const toneClass =
    product.fallbackTone === 'bakery'
      ? 'bg-highlight-soft text-ink'
      : product.fallbackTone === 'cocoa'
      ? 'bg-[#e7e5e4] text-ink'
      : 'bg-accent-soft text-ink';

  const FallbackIcon =
    product.category === 'snack'
      ? Cookie
      : product.category === 'non_coffee'
      ? CupSoda
      : Coffee;

  return (
    <div
      role="img"
      aria-label={`Ilustrasi ${product.name}`}
      className={cn(
        'flex flex-col items-center justify-center gap-2 border-b-2 border-ink p-4 text-center',
        toneClass,
        className
      )}
    >
      <FallbackIcon className="h-9 w-9" strokeWidth={2} aria-hidden="true" />
      <span className="font-display text-xs font-extrabold tracking-tight">
        {product.shortName}
      </span>
    </div>
  );
}
