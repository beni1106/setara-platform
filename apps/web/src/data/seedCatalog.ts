import { Product } from '../types/setara';

export const SEED_PRODUCTS: Product[] = [
  {
    id: 'prod-kopi-susu',
    name: 'Es Kopi Susu Gula Aren',
    shortName: 'Kopi Susu',
    category: 'coffee',
    basePrice: 24000,
    description: 'Espresso double shot, susu segar dingin, dan gula aren cair asli.',
    available: true,
    imageUrl: '/images/menu_es_kopi_susu_1798728468800.jpg',
    fallbackTone: 'espresso',
    aliases: [
      'es kopi susu',
      'kopi susu gula aren',
      'kopi susu',
      'kopsu',
      'gula aren',
      'aren latte',
    ],
    optionGroups: [
      {
        id: 'size',
        label: 'Ukuran',
        required: true,
        choices: [
          { id: 'regular', label: 'Regular', priceDelta: 0, available: true },
          { id: 'large', label: 'Large', priceDelta: 5000, available: true },
        ],
      },
      {
        id: 'sugar',
        label: 'Tingkat Gula',
        required: true,
        choices: [
          { id: 'normal', label: 'Normal', priceDelta: 0, available: true },
          { id: 'less', label: 'Less Sugar', priceDelta: 0, available: true },
          { id: 'none', label: 'Tanpa Gula', priceDelta: 0, available: true },
        ],
      },
      {
        id: 'temp',
        label: 'Suhu',
        required: false,
        choices: [
          { id: 'iced', label: 'Dingin (Es)', priceDelta: 0, available: true },
          { id: 'hot', label: 'Panas', priceDelta: 0, available: true },
        ],
      },
    ],
  },
  {
    id: 'prod-caffe-latte',
    name: 'Caffe Latte',
    shortName: 'Caffe Latte',
    category: 'coffee',
    basePrice: 28000,
    description: 'Espresso halus berpadu susu steamed creamy dengan aroma seimbang.',
    available: true,
    imageUrl: '/images/menu_caffe_latte_1798728469159.jpg',
    fallbackTone: 'espresso',
    aliases: ['caffe latte', 'cafe latte', 'latte', 'kopi latte'],
    optionGroups: [
      {
        id: 'temp',
        label: 'Suhu',
        required: true,
        choices: [
          { id: 'hot', label: 'Panas', priceDelta: 0, available: true },
          { id: 'iced', label: 'Dingin (Es)', priceDelta: 2000, available: true },
        ],
      },
      {
        id: 'size',
        label: 'Ukuran',
        required: true,
        choices: [
          { id: 'regular', label: 'Regular', priceDelta: 0, available: true },
          { id: 'large', label: 'Large', priceDelta: 6000, available: true },
        ],
      },
      {
        id: 'milk',
        label: 'Jenis Susu',
        required: false,
        choices: [
          { id: 'fresh', label: 'Fresh Milk', priceDelta: 0, available: true },
          { id: 'oat', label: 'Oat Milk', priceDelta: 8000, available: true },
        ],
      },
    ],
  },
  {
    id: 'prod-americano',
    name: 'Americano',
    shortName: 'Americano',
    category: 'coffee',
    basePrice: 20000,
    description: 'Espresso single origin dengan air mineral bersih, segar dan ringan.',
    available: true,
    imageUrl: '/images/menu_americano_1798728467997.jpg',
    fallbackTone: 'espresso',
    aliases: ['americano', 'kopi hitam', 'long black', 'es americano'],
    optionGroups: [
      {
        id: 'temp',
        label: 'Suhu',
        required: true,
        choices: [
          { id: 'iced', label: 'Dingin (Es)', priceDelta: 0, available: true },
          { id: 'hot', label: 'Panas', priceDelta: 0, available: true },
        ],
      },
      {
        id: 'size',
        label: 'Ukuran',
        required: true,
        choices: [
          { id: 'regular', label: 'Regular', priceDelta: 0, available: true },
          { id: 'large', label: 'Large', priceDelta: 4000, available: true },
        ],
      },
    ],
  },
  {
    id: 'prod-matcha-latte',
    name: 'Matcha Latte',
    shortName: 'Matcha Latte',
    category: 'non_coffee',
    basePrice: 30000,
    description: 'Bubuk matcha Jepang autentik yang lembut dipadu susu segar dingin.',
    available: true,
    imageUrl: '/images/menu_matcha_latte_1798728470043.jpg',
    fallbackTone: 'cocoa',
    aliases: ['matcha latte', 'matcha', 'green tea latte', 'green tea', 'teh hijau'],
    optionGroups: [
      {
        id: 'temp',
        label: 'Suhu',
        required: true,
        choices: [
          { id: 'iced', label: 'Dingin (Es)', priceDelta: 0, available: true },
          { id: 'hot', label: 'Panas', priceDelta: 0, available: true },
        ],
      },
      {
        id: 'sugar',
        label: 'Tingkat Gula',
        required: true,
        choices: [
          { id: 'normal', label: 'Normal', priceDelta: 0, available: true },
          { id: 'less', label: 'Less Sugar', priceDelta: 0, available: true },
          { id: 'none', label: 'Tanpa Gula', priceDelta: 0, available: true },
        ],
      },
    ],
  },
  {
    id: 'prod-croissant',
    name: 'Butter Croissant',
    shortName: 'Croissant',
    category: 'snack',
    basePrice: 22000,
    description: 'Pastry renyah berlapis mentega Prancis yang dipanggang hangat tiap pagi.',
    available: true,
    imageUrl: '/images/menu_butter_croissant_1798728468347.jpg',
    fallbackTone: 'bakery',
    aliases: ['butter croissant', 'croissant', 'kroisan', 'roti croissant', 'pastry'],
    optionGroups: [
      {
        id: 'serving',
        label: 'Penyajian',
        required: true,
        choices: [
          { id: 'warm', label: 'Dihangatkan', priceDelta: 0, available: true },
          { id: 'room', label: 'Suhu Ruang', priceDelta: 0, available: true },
        ],
      },
    ],
  },
  {
    id: 'prod-kentang-goreng',
    name: 'Kentang Goreng',
    shortName: 'Kentang',
    category: 'snack',
    basePrice: 25000,
    description: 'Kentang potong tipis renyah dengan taburan bumbu pilihan dan saus cocol.',
    available: true,
    imageUrl: '/images/menu_kentang_goreng_1798728470005.jpg',
    fallbackTone: 'bakery',
    aliases: ['kentang goreng', 'kentang', 'french fries', 'fries'],
    optionGroups: [
      {
        id: 'spice',
        label: 'Level Pedas',
        required: true,
        choices: [
          { id: 'original', label: 'Original (Tidak Pedas)', priceDelta: 0, available: true },
          { id: 'medium', label: 'Pedas Sedang', priceDelta: 0, available: true },
          { id: 'hot', label: 'Pedas Ekstra', priceDelta: 2000, available: true },
        ],
      },
      {
        id: 'sauce',
        label: 'Saus Cocol',
        required: false,
        choices: [
          { id: 'mayo', label: 'Garlic Mayo', priceDelta: 0, available: true },
          { id: 'cheese', label: 'Saus Keju', priceDelta: 4000, available: true },
          { id: 'chili', label: 'Sambal Botol', priceDelta: 0, available: true },
        ],
      },
    ],
  },
  {
    id: 'prod-banana-bread',
    name: 'Banana Bread',
    shortName: 'Banana Bread',
    category: 'snack',
    basePrice: 20000,
    description: 'Bolu pisang panggang lembut dengan aroma kayu manis dan kacang kenari.',
    available: true,
    imageUrl: '/images/menu_banana_bread_1798734494840.jpg',
    fallbackTone: 'bakery',
    aliases: ['banana bread', 'roti pisang', 'kue pisang', 'bolu pisang'],
    optionGroups: [
      {
        id: 'serving',
        label: 'Penyajian',
        required: false,
        choices: [
          { id: 'warm', label: 'Dihangatkan', priceDelta: 0, available: true },
          { id: 'room', label: 'Suhu Ruang', priceDelta: 0, available: true },
        ],
      },
    ],
  },
  {
    id: 'prod-coklat-klasik',
    name: 'Coklat Klasik',
    shortName: 'Coklat',
    category: 'non_coffee',
    basePrice: 26000,
    description: 'Minuman kakao pekat dengan susu hangat atau dingin tanpa kafein kopi.',
    available: false,
    imageUrl: '/images/menu_coklat_klasik_1798734497735.jpg',
    fallbackTone: 'cocoa',
    aliases: ['coklat klasik', 'coklat', 'cokelat', 'hot chocolate', 'ice chocolate', 'chocolate'],
    optionGroups: [
      {
        id: 'temp',
        label: 'Suhu',
        required: true,
        choices: [
          { id: 'iced', label: 'Dingin (Es)', priceDelta: 0, available: true },
          { id: 'hot', label: 'Panas', priceDelta: 0, available: true },
        ],
      },
      {
        id: 'sugar',
        label: 'Tingkat Gula',
        required: false,
        choices: [
          { id: 'normal', label: 'Normal', priceDelta: 0, available: true },
          { id: 'less', label: 'Less Sugar', priceDelta: 0, available: true },
        ],
      },
    ],
  },
];

export const CATEGORY_LABELS: Record<'all' | Product['category'], string> = {
  all: 'Semua',
  coffee: 'Kopi',
  non_coffee: 'Non-Kopi',
  snack: 'Makanan Ringan',
};

export const DEMO_QUICK_UTTERANCES: string[] = [
  'Es kopi susu satu less sugar',
  'Pesan caffe latte dan butter croissant buat bawa pulang',
  'Kentang goreng satu yang pedas sedang',
  'Saya mau coklat klasik dingin satu',
];
