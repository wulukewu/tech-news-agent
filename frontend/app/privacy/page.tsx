import { LegalPage } from '@/components/landing/LegalPage';

export default function PrivacyPolicy() {
  return (
    <LegalPage
      doc="privacy"
      sections={['discord', 'stored', 'ai', 'browser', 'retention', 'delete']}
    />
  );
}
