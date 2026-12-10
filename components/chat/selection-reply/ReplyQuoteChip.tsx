import styles from './selection-reply.module.css';
export function ReplyQuoteChip({ quote }: { quote: string }) {
  return <blockquote className={styles.quote}>{quote}</blockquote>;
}
