/**
 * OPMLImportExport Component
 *
 * Provides UI for importing and exporting feed subscriptions in OPML format
 *
 * Validates: Requirements 4.9
 * - THE Feed_Management_Dashboard SHALL support importing/exporting OPML files for feed management
 */

import { useState, useRef } from 'react';
import { Download, Upload, Loader2, FileText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useI18n } from '@/contexts/I18nContext';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { toast } from '@/lib/toast';
import {
  exportToOPML,
  parseOPML,
  downloadOPML,
  readOPMLFile,
  validateOPML,
  type OPMLOutline,
} from '../utils/opml';
import type { Feed } from '@/types/feed';

export interface OPMLImportExportProps {
  feeds: Feed[];
  onImport: (feeds: OPMLOutline[]) => Promise<void>;
  className?: string;
}

export function OPMLImportExport({ feeds, onImport, className = '' }: OPMLImportExportProps) {
  const { t } = useI18n();
  const [importDialogOpen, setImportDialogOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [parsedFeeds, setParsedFeeds] = useState<OPMLOutline[]>([]);
  const [error, setError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const importButtonRef = useRef<HTMLButtonElement>(null);

  const handleExport = () => {
    try {
      const subscribedFeeds = feeds.filter((f) => f.is_subscribed);

      if (subscribedFeeds.length === 0) {
        toast.info(t('errors.opml-no-feeds'));
        return;
      }

      const opmlContent = exportToOPML(subscribedFeeds);
      const filename = `tech-news-subscriptions-${new Date().toISOString().split('T')[0]}.opml`;
      downloadOPML(opmlContent, filename);

      toast.success(t('success.opml-exported', { count: subscribedFeeds.length }));
    } catch (error) {
      console.error('Export error:', error);
      setError(t('errors.opml-export-failed'));
    }
  };

  const handleFileSelect = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setError('');

    try {
      setImporting(true);

      // Read file content
      const content = await readOPMLFile(file);

      // Validate OPML
      const validation = validateOPML(content);
      if (!validation.valid) {
        setError(t('errors.opml-invalid', { error: validation.error || 'Unknown error' }));
        return;
      }

      // Parse OPML
      const parsed = parseOPML(content);

      if (parsed.length === 0) {
        setError(t('errors.opml-no-feeds'));
        return;
      }

      setParsedFeeds(parsed);
      setImportDialogOpen(true);
    } catch (error) {
      console.error('Import error:', error);
      setError(t('errors.opml-read-failed'));
    } finally {
      setImporting(false);
      // Reset file input
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleImportConfirm = async () => {
    setError('');
    try {
      setImporting(true);
      // The page reports the actual number of successful and failed imports.
      await onImport(parsedFeeds);
      setImportDialogOpen(false);
      setParsedFeeds([]);
    } catch (error) {
      console.error('Import confirm error:', error);
      setError(t('errors.opml-import-failed'));
    } finally {
      setImporting(false);
    }
  };

  const handleImportCancel = () => {
    setImportDialogOpen(false);
    setParsedFeeds([]);
  };

  return (
    <>
      <div className={`flex flex-wrap gap-2 ${className}`}>
        <Button variant="outline" onClick={handleExport} className="h-11 flex-1 px-3 sm:flex-none">
          <Download aria-hidden="true" />
          {t('buttons.export-opml')}
        </Button>

        <Button
          ref={importButtonRef}
          variant="outline"
          onClick={() => fileInputRef.current?.click()}
          disabled={importing}
          className="h-11 flex-1 px-3 sm:flex-none"
        >
          {importing ? (
            <>
              <Loader2 className="animate-spin" aria-hidden="true" />
              {t('buttons.importing')}
            </>
          ) : (
            <>
              <Upload aria-hidden="true" />
              {t('buttons.import-opml')}
            </>
          )}
        </Button>

        <input
          ref={fileInputRef}
          type="file"
          accept=".opml,.xml"
          aria-label={t('buttons.import-opml')}
          onChange={handleFileSelect}
          hidden
        />
        {error && !importDialogOpen && (
          <p role="alert" className="w-full text-sm text-destructive">
            {error}
          </p>
        )}
      </div>

      <Dialog open={importDialogOpen} onOpenChange={setImportDialogOpen}>
        <DialogContent
          className="flex flex-col"
          onCloseAutoFocus={(event) => {
            // 匯入視窗是在選檔後才開啟，關閉時需手動把焦點還給匯入按鈕。
            event.preventDefault();
            importButtonRef.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t('dialogs.opml-import.title')}</DialogTitle>
            <DialogDescription>
              {t('dialogs.opml-import.description', { count: parsedFeeds.length })}
            </DialogDescription>
          </DialogHeader>

          <div
            role="region"
            aria-label={t('success.opml-parsed', { count: parsedFeeds.length })}
            className="min-h-24 flex-1 overflow-y-auto"
          >
            <div className="space-y-3">
              {parsedFeeds.map((feed, index) => (
                <Card key={index} className="bg-background/50">
                  <CardHeader className="p-4 pb-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex-1 min-w-0">
                        <CardTitle className="break-words text-base">{feed.text}</CardTitle>
                        {feed.category && (
                          <Badge variant="secondary" className="mt-1 max-w-full break-all">
                            {feed.category}
                          </Badge>
                        )}
                      </div>
                      <FileText className="h-4 w-4 shrink-0 text-signal" aria-hidden="true" />
                    </div>
                  </CardHeader>
                  <CardContent className="p-4 pt-0">
                    <CardDescription className="break-all text-xs">{feed.xmlUrl}</CardDescription>
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={handleImportCancel}
              disabled={importing}
              className="h-11"
            >
              {t('buttons.cancel')}
            </Button>
            <Button onClick={handleImportConfirm} disabled={importing} className="h-11">
              {importing ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  {t('buttons.importing')}
                </>
              ) : (
                t('dialogs.opml-import.confirm-button', { count: parsedFeeds.length })
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
