import { execDbMutation, flSupabase } from '../core/supabase';
import type {
  FlUser,
  TierLevel,
  UserWebAppPermissions,
  WebAppFeatureId,
  WebAppFeaturePermission,
} from '../types/domain';

export interface WebAppFeatureDef {
  id: WebAppFeatureId;
  label: string;
  description: string;
  rentalOnly?: boolean;
  hasExecuteAction: boolean;
  executeLabel?: string;
}

export const WEBAPP_FEATURES: readonly WebAppFeatureDef[] = [
  {
    id: 'mobile_home',
    label: '현장 홈',
    description: '결재 대기 · 출고 대기 · 재고 현황 요약',
    hasExecuteAction: false,
  },
  {
    id: 'mobile_approvals',
    label: '결재 처리',
    description: '결재 대기 문서 조회 및 모바일 승인 · 반려',
    hasExecuteAction: true,
    executeLabel: '승인 · 반려',
  },
  {
    id: 'mobile_inventory',
    label: '재고 · 사용 차감',
    description: '유통 재고 검색 및 소모품 · 공구 현장 사용 차감',
    hasExecuteAction: true,
    executeLabel: '사용 차감',
  },
  {
    id: 'mobile_fulfillment',
    label: '유통 출고 조회',
    description: '유통 출고 대기 · 완료 내역 현장 확인',
    hasExecuteAction: false,
  },
  {
    id: 'mobile_partners',
    label: '거래처 · 연락처',
    description: '거래처 검색, 담당자 전화 연결 및 사업장 조회',
    hasExecuteAction: false,
  },
  {
    id: 'mobile_quotations',
    label: '견적 조회',
    description: '최근 견적 내역 및 금액 확인',
    hasExecuteAction: false,
  },
  {
    id: 'mobile_rental',
    label: '렌탈 자산 · 정비',
    description: '대여중 자산 현황 및 현장 정비 접수 내역 조회',
    rentalOnly: true,
    hasExecuteAction: false,
  },
] as const;

export function getWebAppFeaturesForTenant(rentalEnabled: boolean): WebAppFeatureDef[] {
  return WEBAPP_FEATURES.filter((f) => rentalEnabled || !f.rentalOnly);
}

export function defaultWebAppFeaturePermission(
  featureId: WebAppFeatureId,
  tierLevel: TierLevel
): WebAppFeaturePermission {
  if (tierLevel >= 7) {
    return { canView: true, canExecute: true };
  }
  switch (featureId) {
    case 'mobile_home':
      return { canView: true, canExecute: false };
    case 'mobile_approvals':
      return { canView: tierLevel >= 3, canExecute: tierLevel >= 4 };
    case 'mobile_inventory':
      return { canView: true, canExecute: tierLevel >= 2 };
    case 'mobile_fulfillment':
      return { canView: true, canExecute: false };
    case 'mobile_partners':
      return { canView: true, canExecute: false };
    case 'mobile_quotations':
      return { canView: tierLevel >= 2, canExecute: false };
    case 'mobile_rental':
      return { canView: true, canExecute: false };
  }
}

export function isUserWebAppEnabled(user?: FlUser | null): boolean {
  if (!user) return false;
  return user.webappEnabled !== false;
}

export function resolveUserWebAppPermission(
  user: FlUser | null | undefined,
  featureId: WebAppFeatureId,
  rentalEnabled: boolean
): WebAppFeaturePermission {
  if (!user || !isUserWebAppEnabled(user)) {
    return { canView: false, canExecute: false };
  }
  const def = WEBAPP_FEATURES.find((f) => f.id === featureId);
  if (def?.rentalOnly && !rentalEnabled) {
    return { canView: false, canExecute: false };
  }
  const override = user.webappPermissions?.[featureId];
  if (override && typeof override === 'object') {
    return {
      canView: Boolean(override.canView),
      canExecute: Boolean(override.canView) && Boolean(override.canExecute),
    };
  }
  return defaultWebAppFeaturePermission(featureId, user.tierLevel);
}

export async function saveUserWebAppAccess(params: {
  userId: string;
  webappEnabled: boolean;
  webappPermissions: UserWebAppPermissions;
}): Promise<void> {
  await execDbMutation('웹앱 권한 저장', () =>
    flSupabase
      .from('users')
      .update({
        webapp_enabled: params.webappEnabled,
        webapp_permissions: params.webappPermissions,
        updated_at: new Date().toISOString(),
      })
      .eq('id', params.userId)
  );
}
