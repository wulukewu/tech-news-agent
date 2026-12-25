import { LegalPage } from '@/components/landing/LegalPage';

export default function TermsOfService() {
  return (
    <LegalPage doc="terms" sections={['service', 'content', 'use', 'availability', 'source']} />
  );
}
