import { BookOpen, Briefcase, CalendarDays, ChartLine, CodeXml, DollarSign, LifeBuoy, Lightbulb, Mail, Megaphone, Palette, PenLine, Rocket, ShoppingCart, Target, Users, type LucideIcon } from "lucide-react"
import type { ChatIconId } from "@/lib/chat/profile"

/** Every icon a chat can carry, with the words a screen reader says. Total, so a new id fails `tsc` until it has both. */
export const CHAT_ICONS: Record<ChatIconId, { label: string; Icon: LucideIcon }> = {
  briefcase: { label: "Briefcase", Icon: Briefcase },
  megaphone: { label: "Megaphone", Icon: Megaphone },
  chart: { label: "Chart", Icon: ChartLine },
  money: { label: "Money", Icon: DollarSign },
  cart: { label: "Shopping cart", Icon: ShoppingCart },
  users: { label: "People", Icon: Users },
  support: { label: "Life ring", Icon: LifeBuoy },
  mail: { label: "Mail", Icon: Mail },
  calendar: { label: "Calendar", Icon: CalendarDays },
  pen: { label: "Pen", Icon: PenLine },
  book: { label: "Book", Icon: BookOpen },
  idea: { label: "Light bulb", Icon: Lightbulb },
  target: { label: "Target", Icon: Target },
  rocket: { label: "Rocket", Icon: Rocket },
  code: { label: "Code", Icon: CodeXml },
  palette: { label: "Palette", Icon: Palette },
}

/** Decoration beside the chat's name, which is what names it. */
export function ChatIcon({ id, className }: { id: ChatIconId; className?: string }) {
  const { Icon } = CHAT_ICONS[id]
  return <Icon aria-hidden strokeWidth={1.8} className={className} />
}
