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
    id: 'mobile_inventory',
    label: '재고 조회',
    description: '재고 유형별 재고량 · 금액 · 재고일수 조회 및 소모품 · 공구 사용 차감',
    hasExecuteAction: true,
    executeLabel: '사용 차감',
  },
  {
    id: 'mobile_monthly_summary',
    label: '월별 매입 · 매출',
    description: '연도별 · 월별 매입액 및 매출액 집계 조회',
    hasExecuteAction: false,
  },
  {
    id: 'mobile_schedule',
    label: '입 · 출고 예정일',
    description: '입고 예정일 및 출고 예정일 일정 조회',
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

/**
 * 웹앱 기본 권한 정책:
 * - 기본 허용(전 티어): 재고 조회(유형별 재고량·금액·재고일수), 월별 매입·매출액, 입·출고 예정일
 * - 그 외 기능(결재·거래처·견적·렌탈): 7단계 대표이사 기본 허용, 1~6단계는 권한 설정에서 개별 부여
 */
export function defaultWebAppFeaturePermission(
  featureId: WebAppFeatureId,
  tierLevel: TierLevel
): WebAppFeaturePermission {
  if (tierLevel >= 7) {
    return { canView: true, canExecute: true };
  }
  switch (featureId) {
    case 'mobile_inventory':
      return { canView: true, canExecute: tierLevel >= 2 };
    case 'mobile_monthly_summary':
      return { canView: true, canExecute: false };
    case 'mobile_schedule':
      return { canView: true, canExecute: false };
    case 'mobile_approvals':
    case 'mobile_partners':
    case 'mobile_quotations':
    case 'mobile_rental':
      return { canView: false, canExecute: false };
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
