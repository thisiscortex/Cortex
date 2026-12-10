import {
  AlertTriangle, ArrowDownUp, CheckCircle, ChevronDown, ChevronLeft, ChevronUp, CircleUserRound, Copy, Download, ExternalLink, Lock, Map, Minus, Navigation, Pause, Play, Plus, RefreshCw, Shield, Sparkles, Timer, Trash2, User, Users, ArrowRight, ArrowUpRight, Bed, Bell, Book, Briefcase, Bus, Calendar, Camera, Car, Check, ChevronRight,
  CalendarCheck, Clock, Cloud, CloudFog, CloudLightning, CloudMoon, CloudRain, CloudSnow, CloudSun, CloudSunRain, Moon, Coffee, CreditCard, DollarSign, Droplets, Flame, Gift, Globe, Heart, Home, Info, Lightbulb,
  Luggage, Mail, MapPin, Mountain, Music, Phone, Plane, Search, Share2, ShoppingCart, Snowflake, Star, Sun, Thermometer, Ticket,
  TrendingDown, TrendingUp, Train, Utensils, Wallet, Wifi, Wind, X, Zap, type LucideIcon,
} from 'lucide-react';

/** The icon names ChatGPT replies use, drawn with Cortex's own icon set. Unknown names draw nothing. */
const ICONS: Record<string, LucideIcon> = {
  'alert-triangle': AlertTriangle, warning: AlertTriangle, 'arrow-down-up': ArrowDownUp, 'arrow-right': ArrowRight, 'arrow-up-right': ArrowUpRight,
  bed: Bed, hotel: Bed, bell: Bell, book: Book, briefcase: Briefcase, bus: Bus, calendar: Calendar, camera: Camera, car: Car, check: Check,
  'chevron-right': ChevronRight, clock: Clock, cloud: Cloud, 'cloud-rain': CloudRain, 'cloud-sun': CloudSun, 'cloud-sun-rain': CloudSunRain, 'cloud-snow': CloudSnow, 'cloud-fog': CloudFog, 'cloud-lightning': CloudLightning, 'cloud-moon': CloudMoon, moon: Moon, 'calendar-check': CalendarCheck, coffee: Coffee, 'credit-card': CreditCard,
  'dollar-sign': DollarSign, droplets: Droplets, humidity: Droplets, flame: Flame, gift: Gift, globe: Globe, heart: Heart, home: Home, info: Info,
  lightbulb: Lightbulb, luggage: Luggage, mail: Mail, 'map-pin': MapPin, mountain: Mountain, music: Music, phone: Phone, plane: Plane, search: Search,
  share: Share2, 'shopping-cart': ShoppingCart, snowflake: Snowflake, star: Star, sun: Sun, thermometer: Thermometer, ticket: Ticket,
  'trending-down': TrendingDown, 'trending-up': TrendingUp, train: Train, utensils: Utensils, restaurant: Utensils, wallet: Wallet, wifi: Wifi,
  wind: Wind, x: X, zap: Zap, 'refresh-cw': RefreshCw, reload: RefreshCw, 'circle-user-round': CircleUserRound, user: User, users: Users,
  'check-circle': CheckCircle, 'chevron-down': ChevronDown, 'chevron-left': ChevronLeft, 'chevron-up': ChevronUp, plus: Plus, minus: Minus,
  play: Play, pause: Pause, timer: Timer, trash: Trash2, copy: Copy, download: Download, 'external-link': ExternalLink, map: Map, navigation: Navigation,
  sparkles: Sparkles, shield: Shield, lock: Lock,
};
const SIZE: Record<string, number> = { xs: 12, sm: 14, md: 16, lg: 20, xl: 24, '2xl': 32, '3xl': 40 };

export default function ChatGptIcon({ name, size, color }: { name: unknown; size: unknown; color?: unknown }) {
  const Icon = ICONS[String(name)];
  if (!Icon) return null;
  return <Icon size={SIZE[String(size)] ?? 16} aria-hidden="true" fill={String(name) === 'star' && typeof color === 'string' && color.startsWith('#') ? 'currentColor' : 'none'} style={typeof color === 'string' && /^[#a-z0-9(),.% -]+$/i.test(color) ? { color } : undefined} />;
}
