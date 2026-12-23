import React, { useEffect, useMemo, useState } from 'react';
import { useAppShell } from '../../core/AppShellContext';
import { DEFAULT_TENANT_ID, camelToSnakeRow, execDbMutation, flSupabase, newId } from '../../core/supabase';
import {
  OCR_ENGINE_OPTIONS,
  fetchTenantOcrConfig,
  getDefaultModelForOcrEngine,
  listTenantOcrModels,
  saveTenantOcrConfig,
  testTenantOcrConnection,
} from '../../services/tenantOcrConfigService';
import {
  createYardRecord,
  deleteYardRecord,
  setMainYardRecord,
  updateYardRecord,
} from '../../services/yardService';
import {
  SectionPanel,
  StatusBadge,
  VerticalField,
  actionBtnStyle,
  controlInputStyle,
} from '../../components/UiPrimitives';
import {
  getDocTypesForTenant,
  type DocumentTemplateType,
  type FlDocumentTemplate,
  type FlYard,
  type OcrEngineType,
  type TenantOcrConfig,
} from '../../types/domain';

export const SystemSettingsPage: React.FC = () => {
  const {
    currentUser,
    tenantProfile,
    isRentalEnabled,
    isPopbillTaxInvoiceEnabled,
    datasets,
    refreshAll,
    notifyToast,
    canEditPage,
  } = useAppShell();
  const canEdit = canEditPage('system_settings');
  const visibleDocTypes = useMemo(() => getDocTypesForTenant(isRentalEnabled), [isRentalEnabled]);
  const [busy, setBusy] = useState(false);

  const [tplNotes, setTplNotes] = useState<Record<string, { headerNote: string; footerNote: string }>>({});

  const [ocrConfig, setOcrConfig] = useState<TenantOcrConfig | null>(null);
  const [ocrEngine, setOcrEngine] = useState<OcrEngineType>('GROQ');
  const [ocrModelName, setOcrModelName] = useState(getDefaultModelForOcrEngine('GROQ'));
  const [ocrPlainKey, setOcrPlainKey] = useState('');
  const [ocrEndpoint, setOcrEndpoint] = useState('');
  const [ocrActive, setOcrActive] = useState(true);
  const [ocrSaving, setOcrSaving] = useState(false);
  const [ocrTesting, setOcrTesting] = useState(false);
  const [ocrRefreshingModels, setOcrRefreshingModels] = useState(false);
  const [ocrAvailableModels, setOcrAvailableModels] = useState<string[]>([]);
  const [ocrManualModelInput, setOcrManualModelInput] = useState(false);
  const [ocrTestResult, setOcrTestResult] = useState<{
    ok: boolean;
    message: string;
    testedAt: string;
  } | null>(null);

  const [editingYardId, setEditingYardId] = useState<string | null>(null);
  const [yardCodeInput, setYardCodeInput] = useState('');
  const [yardNameInput, setYardNameInput] = useState('');
  const [yardAddrInput, setYardAddrInput] = useState('');
  const [yardMemoInput, setYardMemoInput] = useState('');
  const [yardIsMainInput, setYardIsMainInput] = useState(false);
  const [yardBusy, setYardBusy] = useState(false);

  const sortedYards = useMemo(
    () =>
      [...datasets.yards].sort((a, b) => {
        if (a.isMain !== b.isMain) return a.isMain ? -1 : 1;
        return (a.yardCode || '').localeCompare(b.yardCode || '', 'ko');
      }),
    [datasets.yards]
  );

  const resetYardForm = () => {
    setEditingYardId(null);
    setYardCodeInput('');
    setYardNameInput('');
    setYardAddrInput('');
    setYardMemoInput('');
    setYardIsMainInput(false);
  };

  const handleStartEditYard = (y: FlYard) => {
    setEditingYardId(y.id);
    setYardCodeInput(y.yardCode || '');
    setYardNameInput(y.name || '');
    setYardAddrInput(y.address || '');
    setYardMemoInput(y.memo || '');
    setYardIsMainInput(Boolean(y.isMain));
  };

  const handleSaveYard = async () => {
    if (!canEdit) return;
    setYardBusy(true);
    try {
      if (editingYardId) {
        const target = datasets.yards.find((y) => y.id === editingYardId);
        if (!target) return;
        await updateYardRecord({
          yard: target,
          yardCode: yardCodeInput,
          name: yardNameInput,
          address: yardAddrInput,
          isMain: yardIsMainInput,
          isActive: true,
          memo: yardMemoInput,
          existingYards: datasets.yards,
        });
        notifyToast('주기장 정보 수정 완료', 'success');
      } else {
        await createYardRecord({
          tenantId: tenantProfile.id || DEFAULT_TENANT_ID,
          yardCode: yardCodeInput,
          name: yardNameInput,
          address: yardAddrInput,
          isMain: yardIsMainInput,
          memo: yardMemoInput,
          existingYards: datasets.yards,
        });
        notifyToast('신규 주기장 등록 완료', 'success');
      }
      resetYardForm();
      await refreshAll();
    } catch (err) {
      notifyToast(err instanceof Error ? err.message : '주기장 저장 실패', 'error');
    } finally {
      setYardBusy(false);
    }
  };

  const handleSetMainYard = async (y: FlYard) => {
    if (!canEdit || y.isMain) return;
    setYardBusy(true);
    try {
      await setMainYardRecord(y.id);
      await refreshAll();
      notifyToast(`${y.name} 주 주기장 지정 완료`, 'success');
    } catch (err) {
      notifyToast(err instanceof Error ? err.message : '주 주기장 변경 실패', 'error');
    } finally {
      setYardBusy(false);
    }
  };

  const handleDeleteYard = async (y: FlYard) => {
    if (!canEdit) return;
    setYardBusy(true);
    try {
      await deleteYardRecord(y);
      if (editingYardId === y.id) resetYardForm();
      await refreshAll();
      notifyToast(`${y.name} 삭제 완료`, 'success');
    } catch (err) {
      notifyToast(err instanceof Error ? err.message : '주기장 삭제 실패', 'error');
    } finally {
      setYardBusy(false);
    }
  };

  useEffect(() => {
    let alive = true;
    const tid = tenantProfile.id || DEFAULT_TENANT_ID;
    const tcode = tenantProfile.tenantCode || 'EBRO_FL';
    void fetchTenantOcrConfig(tid, tcode)
      .then((cfg) => {
        if (!alive) return;
        setOcrConfig(cfg);
        setOcrEngine(cfg.engine);
        setOcrModelName(cfg.modelName || getDefaultModelForOcrEngine(cfg.engine));
        setOcrEndpoint(cfg.apiEndpoint || '');
        setOcrActive(cfg.isActive);
        setOcrPlainKey('');
        const cached = cfg.engineConfigs?.[cfg.engine]?.cachedModels || [];
        setOcrAvailableModels(cached);
        setOcrManualModelInput(false);
      })
      .catch(() => {
        // 초기 조회 실패 시 기본값 유지
      });
    return () => {
      alive = false;
    };
  }, [tenantProfile.id, tenantProfile.tenantCode]);

  const handleOcrEngineSelect = (nextEngine: OcrEngineType) => {
    setOcrEngine(nextEngine);
    const slot = ocrConfig?.engineConfigs?.[nextEngine];
    setOcrModelName(slot?.modelName || getDefaultModelForOcrEngine(nextEngine));
    setOcrEndpoint(slot?.apiEndpoint || '');
    setOcrPlainKey('');
    setOcrAvailableModels(slot?.cachedModels || []);
    setOcrManualModelInput(false);
    setOcrTestResult(null);
  };

  const handleRefreshOcrModels = async () => {
    setOcrRefreshingModels(true);
    try {
      const res = await listTenantOcrModels({
        tenantId: tenantProfile.id || DEFAULT_TENANT_ID,
        tenantCode: tenantProfile.tenantCode || 'EBRO_FL',
        engine: ocrEngine,
        plainApiKey: ocrPlainKey.trim() || undefined,
      });
      if (!res.success || res.models.length === 0) {
        notifyToast(res.error || '조회된 활성 모델이 없습니다.', 'error');
        return;
      }
      const ids = res.models.map((m) => m.id);
      setOcrAvailableModels(ids);
      setOcrManualModelInput(false);
      if (!ids.includes(ocrModelName)) {
        const firstRec = res.models.find((m) => m.recommended)?.id || ids[0];
        setOcrModelName(firstRec);
      }
      notifyToast(`활성 모델 ${ids.length}건 최신화 완료`, 'success');
    } catch (err) {
      notifyToast(err instanceof Error ? err.message : '모델 목록 조회 실패', 'error');
    } finally {
      setOcrRefreshingModels(false);
    }
  };

  const selectedEngineHasSavedKey = Boolean(
    ocrConfig?.engineConfigs?.[ocrEngine]?.apiKeyEncrypted ||
      (ocrConfig?.engine === ocrEngine && ocrConfig?.apiKeyEncrypted)
  );

  const handleSaveOcrConfig = async () => {
    if (!canEdit) return;
    if (!ocrPlainKey.trim() && !selectedEngineHasSavedKey) {
      notifyToast('선택한 엔진의 인증키를 입력해 주세요.', 'error');
      return;
    }
    if (ocrEngine === 'CLOVA' && !ocrEndpoint.trim()) {
      notifyToast('네이버 클로바는 호출 주소를 입력해야 합니다.', 'error');
      return;
    }
    setOcrSaving(true);
    try {
      const saved = await saveTenantOcrConfig({
        tenantId: tenantProfile.id || DEFAULT_TENANT_ID,
        tenantCode: tenantProfile.tenantCode || 'EBRO_FL',
        engine: ocrEngine,
        modelName: ocrModelName,
        plainApiKey: ocrPlainKey,
        existingConfig: ocrConfig,
        apiEndpoint: ocrEndpoint,
        cachedModels: ocrAvailableModels,
        isActive: ocrActive,
        updatedBy: currentUser?.name || '관리자',
      });
      setOcrConfig(saved);
      setOcrPlainKey('');

      if (!saved.isActive) {
        setOcrTestResult(null);
        notifyToast('문서판독 엔진 설정 저장 완료', 'success');
        return;
      }

      setOcrTesting(true);
      try {
        const testRes = await testTenantOcrConnection({
          tenantId: saved.tenantId,
          tenantCode: saved.tenantCode,
          engine: saved.engine,
          modelName: saved.modelName,
          apiEndpoint: saved.apiEndpoint || undefined,
        });
        const testedAt = new Date().toLocaleTimeString('ko-KR', { hour12: false });
        setOcrTestResult({ ok: testRes.success, message: testRes.message, testedAt });
        notifyToast(
          testRes.success
            ? `엔진 설정 저장 및 연결 확인 완료 · ${testRes.message}`
            : `엔진 설정 저장됨 · 연결 실패: ${testRes.message}`,
          testRes.success ? 'success' : 'error'
        );
      } catch (testErr) {
        const msg = testErr instanceof Error ? testErr.message : '연결 테스트 실패';
        const testedAt = new Date().toLocaleTimeString('ko-KR', { hour12: false });
        setOcrTestResult({ ok: false, message: msg, testedAt });
        notifyToast(`엔진 설정 저장됨 · 연결 실패: ${msg}`, 'error');
      } finally {
        setOcrTesting(false);
      }
    } catch (err) {
      notifyToast(err instanceof Error ? err.message : '문서판독 엔진 설정 저장 실패', 'error');
    } finally {
      setOcrSaving(false);
    }
  };

  const handleTestOcrConnection = async () => {
    setOcrTesting(true);
    try {
      const res = await testTenantOcrConnection({
        tenantId: tenantProfile.id || DEFAULT_TENANT_ID,
        tenantCode: tenantProfile.tenantCode || 'EBRO_FL',
        engine: ocrEngine,
        modelName: ocrModelName,
        plainApiKey: ocrPlainKey.trim() || undefined,
        apiEndpoint: ocrEndpoint.trim() || undefined,
      });
      const testedAt = new Date().toLocaleTimeString('ko-KR', { hour12: false });
      setOcrTestResult({ ok: res.success, message: res.message, testedAt });
      notifyToast(res.message, res.success ? 'success' : 'error');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '연결 테스트 실패';
      const testedAt = new Date().toLocaleTimeString('ko-KR', { hour12: false });
      setOcrTestResult({ ok: false, message: msg, testedAt });
      notifyToast(msg, 'error');
    } finally {
      setOcrTesting(false);
    }
  };

  const handleUploadTemplateFile = async (docType: DocumentTemplateType, file: File) => {
    const reader = new FileReader();
    reader.onload = async () => {
      const result = String(reader.result || '');
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      setBusy(true);
      try {
        const existing = datasets.documentTemplates.find((t) => t.docType === docType);
        const nowIso = new Date().toISOString();
        if (existing) {
          await execDbMutation('문서 양식 업로드 갱신', () =>
            flSupabase
              .from('document_templates')
              .update(
                camelToSnakeRow({
                  templateName: file.name,
                  templateBase64: base64,
                  updatedBy: currentUser?.name || '관리자',
                  updatedAt: nowIso,
                })
              )
              .eq('id', existing.id)
          );
        } else {
          const rec: FlDocumentTemplate = {
            id: newId('TPL'),
            tenantId: DEFAULT_TENANT_ID,
            docType,
            templateName: file.name,
            templateBase64: base64,
            isDefault: true,
            updatedBy: currentUser?.name || '관리자',
            updatedAt: nowIso,
          };
          await execDbMutation('문서 양식 신규 등록', () =>
            flSupabase.from('document_templates').insert(camelToSnakeRow({ ...rec }))
          );
        }
        await refreshAll();
        notifyToast(`${docType} 양식 파일 저장 완료`, 'success');
      } catch (err) {
        notifyToast(err instanceof Error ? err.message : '양식 업로드 실패', 'error');
      } finally {
        setBusy(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveTemplateNotes = async (docType: DocumentTemplateType) => {
    const existing = datasets.documentTemplates.find((t) => t.docType === docType);
    const notes = tplNotes[docType] || {
      headerNote: existing?.headerNote || '',
      footerNote: existing?.footerNote || '',
    };
    setBusy(true);
    try {
      const nowIso = new Date().toISOString();
      if (existing) {
        await execDbMutation('문서 문구 저장', () =>
          flSupabase
            .from('document_templates')
            .update(
              camelToSnakeRow({
                headerNote: notes.headerNote,
                footerNote: notes.footerNote,
                updatedBy: currentUser?.name || '관리자',
                updatedAt: nowIso,
              })
            )
            .eq('id', existing.id)
        );
      } else {
        await execDbMutation('문서 문구 등록', () =>
          flSupabase.from('document_templates').insert(
            camelToSnakeRow({
              id: newId('TPL'),
              tenantId: DEFAULT_TENANT_ID,
              docType,
              templateName: `${docType} 기본양식`,
              headerNote: notes.headerNote,
              footerNote: notes.footerNote,
              isDefault: true,
              updatedBy: currentUser?.name || '관리자',
              updatedAt: nowIso,
            })
          )
        );
      }
      await refreshAll();
      notifyToast(`${docType} 특약 문구 저장 완료`, 'success');
    } catch (err) {
      notifyToast(err instanceof Error ? err.message : '양식 문구 저장 실패', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-page-gap)' }}>
      <SectionPanel
        title="시스템 설정 · 문서 양식 · 도장"
        manualId="sys-tabs"
      >
        <div data-manual-id="sys-body">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-stack-gap)' }}>
            <div
              style={{
                padding: 'var(--space-subbox-pad-y) var(--space-subbox-pad-x)',
                border: '1px solid var(--table-border-color)',
                borderRadius: '6px',
                backgroundColor: 'var(--bg-app)',
                fontSize: '13px',
                display: 'flex',
                alignItems: 'center',
                gap: 'var(--space-conservation-gap)',
                flexWrap: 'wrap',
              }}
            >
              <span>법인명: {tenantProfile.corporateName}</span>
              <span>사업자번호: {tenantProfile.businessNumber}</span>
              <span>도장이미지 연동: {tenantProfile.stampImageUrl || tenantProfile.stampBase64 ? '연동됨' : '미등록'}</span>
              <span>영업범위: {isRentalEnabled ? '유통·렌탈 통합' : '유통 전용'}</span>
              <span>전자세금계산서 연동: {isPopbillTaxInvoiceEnabled ? '팝빌 활성' : '비활성'}</span>
            </div>

            {visibleDocTypes.map((dt) => {
              const tpl = datasets.documentTemplates.find((t) => t.docType === dt);
              const draft = tplNotes[dt] || {
                headerNote: tpl?.headerNote || '',
                footerNote: tpl?.footerNote || '',
              };
              return (
                <div
                  key={dt}
                  style={{
                    padding: 'var(--space-subbox-pad-x)',
                    border: '1px solid var(--table-border-color)',
                    borderRadius: '6px',
                    backgroundColor: 'var(--bg-app)',
                    display: 'grid',
                    gridTemplateColumns: '140px 1fr 1fr auto',
                    gap: 'var(--space-field-grid-gap)',
                    alignItems: 'end',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '13.5px' }}>{dt.replace('_', ' · ')}</div>
                    <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                      {tpl?.templateBase64 ? `사용자 양식 · ${tpl.templateName}` : '내장 표준양식'}
                    </div>
                  </div>
                  <VerticalField label="특약 · 머리글 문구">
                    <input
                      type="text"
                      value={draft.headerNote}
                      onChange={(e) =>
                        setTplNotes((p) => ({
                          ...p,
                          [dt]: { ...draft, headerNote: e.target.value },
                        }))
                      }
                      style={controlInputStyle}
                    />
                  </VerticalField>
                  <VerticalField label="하단 안내 문구">
                    <input
                      type="text"
                      value={draft.footerNote}
                      onChange={(e) =>
                        setTplNotes((p) => ({
                          ...p,
                          [dt]: { ...draft, footerNote: e.target.value },
                        }))
                      }
                      style={controlInputStyle}
                    />
                  </VerticalField>
                  <div style={{ display: 'flex', gap: 'var(--space-tight-gap)', alignItems: 'center' }}>
                    {canEdit && (
                      <>
                        <label style={{ ...actionBtnStyle('secondary', true), cursor: 'pointer' }}>
                          양식 업로드
                          <input
                            type="file"
                            accept=".xlsx,.xls"
                            style={{ display: 'none' }}
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) handleUploadTemplateFile(dt, f);
                            }}
                          />
                        </label>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleSaveTemplateNotes(dt)}
                          style={actionBtnStyle('primary', true)}
                        >
                          문구 저장
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </SectionPanel>

      <SectionPanel
        title="문서판독 엔진 설정"
        rightSlot={
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-inline-gap)' }}>
            <StatusBadge
              label={
                !ocrActive
                  ? '비활성'
                  : ocrTestResult
                    ? ocrTestResult.ok
                      ? '연결 정상'
                      : '연결 실패'
                    : selectedEngineHasSavedKey
                      ? '인증키 등록됨'
                      : '인증키 미등록'
              }
              tone={
                !ocrActive
                  ? 'neutral'
                  : ocrTestResult
                    ? ocrTestResult.ok
                      ? 'success'
                      : 'danger'
                    : selectedEngineHasSavedKey
                      ? 'success'
                      : 'warning'
              }
            />
            <button
              type="button"
              disabled={ocrRefreshingModels || ocrTesting || ocrSaving || (!selectedEngineHasSavedKey && !ocrPlainKey.trim())}
              onClick={handleRefreshOcrModels}
              style={actionBtnStyle('secondary', true)}
            >
              {ocrRefreshingModels ? '조회 중' : '모델 최신화'}
            </button>
            <button
              type="button"
              disabled={ocrTesting || ocrSaving || !selectedEngineHasSavedKey}
              onClick={handleTestOcrConnection}
              style={actionBtnStyle('secondary', true)}
            >
              {ocrTesting ? '테스트 중' : '연결 테스트'}
            </button>
            {canEdit && (
              <button
                type="button"
                disabled={ocrSaving || ocrTesting}
                onClick={handleSaveOcrConfig}
                style={actionBtnStyle('primary', true)}
              >
                {ocrSaving ? '저장 중' : ocrTesting ? '연결 확인 중' : '저장 및 연결 테스트'}
              </button>
            )}
          </div>
        }
      >
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
            gap: 'var(--space-field-grid-gap)',
            alignItems: 'end',
          }}
        >
          <VerticalField label="판독 엔진" required>
            <select
              disabled={!canEdit}
              value={ocrEngine}
              onChange={(e) => handleOcrEngineSelect(e.target.value as OcrEngineType)}
              style={controlInputStyle}
            >
              {OCR_ENGINE_OPTIONS.map((opt) => (
                <option key={opt.engine} value={opt.engine}>
                  {opt.label}
                </option>
              ))}
            </select>
          </VerticalField>
          <VerticalField label="모델명">
            {ocrAvailableModels.length > 0 && !ocrManualModelInput ? (
              <select
                disabled={!canEdit}
                value={ocrAvailableModels.includes(ocrModelName) ? ocrModelName : '__CUSTOM__'}
                onChange={(e) => {
                  if (e.target.value === '__CUSTOM__') {
                    setOcrManualModelInput(true);
                  } else {
                    setOcrModelName(e.target.value);
                  }
                }}
                style={controlInputStyle}
              >
                {ocrAvailableModels.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
                <option value="__CUSTOM__">직접 입력</option>
              </select>
            ) : (
              <input
                type="text"
                disabled={!canEdit}
                value={ocrModelName}
                onChange={(e) => setOcrModelName(e.target.value)}
                placeholder={getDefaultModelForOcrEngine(ocrEngine)}
                style={controlInputStyle}
              />
            )}
          </VerticalField>
          <VerticalField label="전용 인증키" required={!selectedEngineHasSavedKey}>
            <input
              type="password"
              disabled={!canEdit}
              value={ocrPlainKey}
              onChange={(e) => setOcrPlainKey(e.target.value)}
              placeholder={selectedEngineHasSavedKey ? '저장된 키 유지 · 변경 시 입력' : '인증키 입력'}
              style={controlInputStyle}
            />
          </VerticalField>
          <VerticalField label="호출 주소" required={ocrEngine === 'CLOVA'}>
            <input
              type="text"
              disabled={!canEdit}
              value={ocrEndpoint}
              onChange={(e) => setOcrEndpoint(e.target.value)}
              placeholder={ocrEngine === 'CLOVA' ? '클로바 호출 주소 필수' : '기본 주소 사용'}
              style={controlInputStyle}
            />
          </VerticalField>
          <VerticalField label="사용 여부">
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                height: 'var(--space-control-h)',
                padding: '0 var(--space-control-pad-x)',
                borderRadius: '6px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-card)',
                fontSize: '12.5px',
                fontWeight: 600,
                cursor: canEdit ? 'pointer' : 'default',
                whiteSpace: 'nowrap',
              }}
            >
              <input
                type="checkbox"
                disabled={!canEdit}
                checked={ocrActive}
                onChange={(e) => setOcrActive(e.target.checked)}
              />
              <span>{ocrActive ? '사용함' : '사용안함'}</span>
            </label>
          </VerticalField>
        </div>
        {ocrTestResult && (
          <div
            style={{
              marginTop: 'var(--space-inline-gap)',
              padding: 'var(--space-compact-pad-y) var(--space-compact-pad-x)',
              borderRadius: '6px',
              border: `1px solid ${ocrTestResult.ok ? 'var(--success)' : 'var(--danger)'}`,
              backgroundColor: ocrTestResult.ok ? 'var(--success-light)' : 'var(--danger-light)',
              color: ocrTestResult.ok ? 'var(--success)' : 'var(--danger)',
              fontSize: '12.5px',
              fontWeight: 600,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 'var(--space-inline-gap)',
            }}
          >
            <span>{ocrTestResult.message}</span>
            <span style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>{ocrTestResult.testedAt}</span>
          </div>
        )}
      </SectionPanel>

      <SectionPanel
        title={`주기장 마스터 · ${sortedYards.length}곳`}
        rightSlot={
          editingYardId ? (
            <button type="button" onClick={resetYardForm} style={actionBtnStyle('secondary', true)}>
              편집 취소
            </button>
          ) : undefined
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-stack-gap)' }}>
          {canEdit && (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '110px 160px 1.6fr 1fr 125px auto',
                gap: 'var(--space-field-grid-gap)',
                alignItems: 'end',
              }}
            >
              <VerticalField label="주기장 코드" minWidth={0}>
                <input
                  type="text"
                  value={yardCodeInput}
                  onChange={(e) => setYardCodeInput(e.target.value)}
                  placeholder="자동 채번"
                  style={controlInputStyle}
                />
              </VerticalField>
              <VerticalField label="주기장 명칭" minWidth={0} required>
                <input
                  type="text"
                  value={yardNameInput}
                  onChange={(e) => setYardNameInput(e.target.value)}
                  placeholder="예: 화성 제2주기장"
                  style={controlInputStyle}
                />
              </VerticalField>
              <VerticalField label="주소" minWidth={0}>
                <input
                  type="text"
                  value={yardAddrInput}
                  onChange={(e) => setYardAddrInput(e.target.value)}
                  placeholder={tenantProfile.businessAddress || '주기장 주소 입력'}
                  style={controlInputStyle}
                />
              </VerticalField>
              <VerticalField label="비고" minWidth={0}>
                <input
                  type="text"
                  value={yardMemoInput}
                  onChange={(e) => setYardMemoInput(e.target.value)}
                  style={controlInputStyle}
                />
              </VerticalField>
              <VerticalField label="주 주기장" minWidth={0}>
                <label
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    height: 'var(--space-control-h)',
                    padding: '0 var(--space-control-pad-x)',
                    borderRadius: '6px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-card)',
                    fontSize: '12px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={yardIsMainInput}
                    onChange={(e) => setYardIsMainInput(e.target.checked)}
                  />
                  <span>주 주기장</span>
                </label>
              </VerticalField>
              <button
                type="button"
                disabled={yardBusy}
                onClick={handleSaveYard}
                style={actionBtnStyle('primary')}
              >
                {yardBusy ? '저장 중' : editingYardId ? '주기장 저장' : '주기장 추가'}
              </button>
            </div>
          )}

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
              <thead>
                <tr style={{ backgroundColor: 'var(--bg-header)', borderBottom: '1px solid var(--border-color)' }}>
                  <th style={{ padding: '7px 8px', textAlign: 'center', whiteSpace: 'nowrap', width: '95px' }}>구분</th>
                  <th style={{ padding: '7px 8px', textAlign: 'left', whiteSpace: 'nowrap', width: '105px' }}>코드</th>
                  <th style={{ padding: '7px 8px', textAlign: 'left', whiteSpace: 'nowrap', width: '165px' }}>주기장 명칭</th>
                  <th style={{ padding: '7px 8px', textAlign: 'left', whiteSpace: 'nowrap' }}>주소</th>
                  <th style={{ padding: '7px 8px', textAlign: 'left', whiteSpace: 'nowrap', width: '160px' }}>비고</th>
                  {canEdit && (
                    <th style={{ padding: '7px 8px', textAlign: 'center', whiteSpace: 'nowrap', width: '210px' }}>관리</th>
                  )}
                </tr>
              </thead>
              <tbody>
                {sortedYards.map((y) => (
                  <tr key={y.id} style={{ borderBottom: '1px solid var(--table-row-border)' }}>
                    <td style={{ padding: '6px 8px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                      <StatusBadge
                        label={y.isMain ? '주 주기장' : '보조 주기장'}
                        tone={y.isMain ? 'primary' : 'neutral'}
                      />
                    </td>
                    <td style={{ padding: '6px 8px', whiteSpace: 'nowrap', fontWeight: 600 }}>{y.yardCode}</td>
                    <td style={{ padding: '6px 8px', whiteSpace: 'nowrap', fontWeight: 700 }}>{y.name}</td>
                    <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>{y.address || '-'}</td>
                    <td style={{ padding: '6px 8px', whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>
                      {y.memo || '-'}
                    </td>
                    {canEdit && (
                      <td style={{ padding: '6px 8px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', gap: '4px' }}>
                          {!y.isMain && (
                            <button
                              type="button"
                              disabled={yardBusy}
                              onClick={() => handleSetMainYard(y)}
                              style={actionBtnStyle('secondary', true)}
                            >
                              주 지정
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={yardBusy}
                            onClick={() => handleStartEditYard(y)}
                            style={actionBtnStyle('secondary', true)}
                          >
                            수정
                          </button>
                          {!y.isMain && (
                            <button
                              type="button"
                              disabled={yardBusy}
                              onClick={() => handleDeleteYard(y)}
                              style={actionBtnStyle('danger', true)}
                            >
                              삭제
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </SectionPanel>
    </div>
  );
};
