import McpManagerModal from '../McpManagerModal';
import AntigravityMcpModal from './AntigravityMcpModal';

export default function ProviderMcpManager(props: {
  provider: 'claude' | 'codex' | 'meta' | 'antigravity';
  open: boolean; initialView?: 'mcp' | 'plugins'; onClose: () => void; onCreateUserMcp?: () => void;
}) {
  return props.provider === 'antigravity'
    ? <AntigravityMcpModal open={props.open} onClose={props.onClose} onCreateUserMcp={props.onCreateUserMcp} />
    : <McpManagerModal {...props} provider={props.provider} />;
}
