<template>
  <SettingsShell>
  <section ref="pageRef" class="master-data-import-page" tabindex="-1" data-testid="master-data-import-page">
    <DocumentCommandHeader class="settings-command" title="Excel 导入">
      <template #actions>
        <span class="settings-caption">{{ importState.statusLabel.value }}</span>
        <button
          type="button"
          :disabled="!canImport || importState.templateDownloading.value || importState.busy.value"
          data-testid="master-data-import-template-download"
          @click="importState.downloadTemplate"
        >
          {{ importState.templateDownloading.value ? "下载中…" : "下载预置模板" }}
        </button>
        <button
          type="button"
          :disabled="importState.busy.value"
          data-testid="master-data-import-reset"
          @click="importState.resetWorkspace()"
        >
          重置
        </button>
      </template>
    </DocumentCommandHeader>

    <div class="master-data-import-layout">
      <div class="master-data-import-workspace">
        <section class="import-section master-data-import-upload-card">
          <div class="master-data-import-card__head">
            <div>
              <h3>上传与预检</h3>
              <p>请先下载当前类型模板，填写后上传原始 .xlsx 文件。</p>
            </div>
            <span class="master-data-import-tenant" data-testid="master-data-import-tenant">
              当前账套：<strong>{{ tenantName }}</strong>
              <small>{{ accountSetCode }}</small>
            </span>
          </div>

          <div class="master-data-import-controls">
            <label class="master-data-import-field">
              <span>资料类型</span>
              <select
                :value="importState.selectedType.value"
                :disabled="!canImport || importState.busy.value"
                data-testid="master-data-import-type"
                @change="handleTypeChange"
              >
                <option v-for="definition in available" :key="definition.type" :value="definition.type">
                  {{ definition.label }}
                </option>
              </select>
            </label>
            <label v-if="special">导入方式
              <select v-model="importState.mode.value" :disabled="importState.busy.value || !!importState.currentJob.value" data-testid="fitment-mode">
                <option value="MERGE">增量补录</option><option value="ADD">仅新增</option><option value="REPLACE">按物料替换</option>
              </select>
            </label>
            <div v-else class="master-data-import-template-meta">
              <span>模板版本</span>
              <strong>{{ importState.selectedTemplate.value ? `v${importState.selectedTemplate.value.templateVersion}` : "未加载" }}</strong>
              <small>{{ importState.selectedTemplate.value?.description || `${importState.selectedDefinition.value.label}预置模板` }}</small>
            </div>
          </div>

          <div class="master-data-import-hints" data-testid="master-data-import-limit-hint">
            <span><strong>.xlsx / 10 MB / 5,000 行</strong>，文件限制以后端校验为准</span>
            <span v-if="importState.selectedType.value.startsWith('bom')">母件、子件和发料仓库编码请用文本格式，导入时统一转为大写。不允许公式，请粘贴为值。每行填写一个直接子件，按母件整表建草稿。仓库留空取物料默认仓，已有草稿不能升版。</span>
            <span v-else-if="special">物料编码和 OE 号请填文本，车型中英文至少填一项。增量只补空缺，替换只影响文件内物料的同类明细。</span>
            <span v-else-if="partner">编码用文本，按对照和币种新增或更新。缺席行保持不变。</span>
            <span v-else><strong>只新增</strong>，不更新、不覆盖、不跳过错误行</span>
            <span v-if="!special && !partner"><strong>导入后为草稿</strong>，不会自动审核</span>
            <span><strong>整批原子</strong>，任一失败全部回滚</span>
            <span v-if="['productName', 'product'].includes(importState.selectedType.value)" data-testid="master-data-import-product-name-hint"><strong>先名称，后物料</strong>：物料名称必填、备注可选；名称导入后须显式审核，才能用于物料导入。</span>
          </div>

          <div class="master-data-import-file-zone" :class="{ selected: importState.selectedFile.value }">
            <label class="master-data-import-file-picker">
              <span>{{ importState.selectedFile.value ? "重新选择文件" : "选择 .xlsx 文件" }}</span>
              <input
                :key="importState.fileInputKey.value"
                type="file"
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                :disabled="!canImport || importState.busy.value"
                data-testid="master-data-import-file"
                @change="handleFileSelected"
              />
            </label>
            <div class="master-data-import-file-name">
              <strong>{{ importState.selectedFile.value?.name || "尚未选择文件" }}</strong>
              <small v-if="importState.selectedFile.value">{{ importState.fileSizeLabel.value }}</small>
              <small v-else>浏览器不读取文件内容，文件将直接上传到服务端预检。</small>
            </div>
            <button
              type="button"
              :disabled="!importState.selectedFile.value || importState.busy.value"
              data-testid="master-data-import-file-clear"
              @click="importState.clearFile"
            >
              清除
            </button>
          </div>

          <div class="master-data-import-upload-actions">
            <button
              class="primary-action"
              type="button"
              :disabled="!importState.canPreview.value"
              data-testid="master-data-import-dry-run"
              @click="importState.runPreview"
            >
              {{ importState.workflowState.value === "DRY_RUNNING" ? "正在预检…" : "上传并预检" }}
            </button>
            <span
              class="master-data-import-status"
              :class="`is-${importState.statusTone.value}`"
              role="status"
              aria-live="polite"
              data-testid="master-data-import-status"
            >
              {{ importState.statusLabel.value }}
            </span>
            <FeedbackToast :message="importState.message.value" data-testid="master-data-import-message" />
          </div>
          <p v-if="!canImport" class="master-data-import-warning">当前账号无基础资料维护权限，不能执行导入。</p>
        </section>

        <section class="import-section master-data-import-summary-card">
          <div class="master-data-import-card__head">
            <div>
              <h3>预检摘要</h3>
              <p v-if="importState.currentJob.value">{{ importState.currentJob.value.fileName }}</p>
              <p v-else>上传后由服务端返回真实计数与可确认状态。</p>
            </div>
            <small v-if="importState.currentJob.value?.expiresAt">有效期至 {{ formatDateTime(importState.currentJob.value.expiresAt) }}</small>
          </div>

          <div v-if="summary" class="bom-groups">
            新增 {{ summary.added }} · 调价 {{ summary.changed }} · 未变价 {{ summary.unchanged }} · 错误 {{ summary.errors }} · 资料变更 {{ summary.metadataChanged }}
            <p v-if="summary.requiresHighImpactConfirm" class="master-data-import-warning">含大幅调价或零价，请重点核对。</p>
          </div>
          <div v-if="plan" class="bom-groups">
            <p v-if="plan.duplicate" class="master-data-import-warning">同一文件已在本账套导入，请核对后再确认。</p>
            <p v-for="warning in plan.warnings" :key="warning" class="master-data-import-warning">{{ warning }}</p>
            <details v-for="d in plan.differences" :key="d.code" :open="plan.mode === 'REPLACE'">
              <summary>{{ d.code }} · 新增 {{ d.added.length }}，补录 {{ d.changed.length }}，删除 {{ d.removed.length }} · 主条 {{ d.oldMain }} → {{ d.newMain }}</summary>
              <div v-if="d.removed.length">删除 {{ d.removed.join('、') }}</div>
              <div v-if="d.added.length">新增 {{ d.added.join('、') }}</div>
              <div v-if="d.changed.length">补录 {{ d.changed.join('、') }}</div>
            </details>
            <p v-for="item in plan.collisions" :key="item" class="master-data-import-warning">撞码 {{ item }}</p>
            <label v-if="plan.collisions.length && importState.currentJob.value?.canConfirm"><input type="checkbox" v-model="importState.collisionsConfirmed.value" />已核对以上跨物料撞码，确认保留</label>
          </div>
          <p v-if="importState.currentJob.value?.bomSummary" :class="{ 'master-data-import-warning': importState.currentJob.value.bomSummary.includes('⚠') }">
            {{ importState.currentJob.value.bomSummary }}
          </p>
          <div class="master-data-import-summary">
            <div data-testid="master-data-import-summary-total">
              <span>总行数</span>
              <strong>{{ importState.currentJob.value?.totalRows ?? 0 }}</strong>
            </div>
            <div data-testid="master-data-import-summary-valid">
              <span>有效行</span>
              <strong>{{ importState.currentJob.value?.validRows ?? 0 }}</strong>
            </div>
            <div class="danger" data-testid="master-data-import-summary-errors">
              <span>错误行</span>
              <strong>{{ importState.currentJob.value?.errorRows ?? 0 }}</strong>
            </div>
            <div class="write-count" data-testid="master-data-import-summary-write-count">
              <span>{{ partner ? "已写价格" : "本批写入" }}</span>
              <strong>{{ importState.actualWriteCount.value }}</strong>
            </div>
          </div>

          <div class="master-data-import-summary-actions">
            <button
              type="button"
              :disabled="!importState.canDownloadErrorReceipt.value"
              data-testid="master-data-import-error-receipt"
              @click="importState.downloadErrorReceipt"
            >
              {{ importState.receiptDownloading.value
                ? "生成中…"
                : importState.currentJob.value?.errorRows
                  ? "下载错误回执"
                  : partner ? "下载 CSV 回执" : "下载预检回执" }}
            </button>
            <button
              class="primary-action"
              type="button"
              :disabled="!importState.canConfirm.value"
              data-testid="master-data-import-confirm"
              @click="importState.openConfirmDialog"
            >
              确认导入
            </button>
          </div>

          <div
            v-if="importState.currentJob.value?.status === 'COMMITTED'"
            class="master-data-import-result"
            data-testid="master-data-import-result"
          >
            <strong>导入完成</strong>
            <span v-if="importState.currentJob.value.bomSummary">已写入 {{ importState.currentJob.value.committedRows }} 行 BOM 明细，请到 BOM 维护核对并审核。</span>
            <span v-else-if="special">适配资料已更新，可在适配总表核对。</span>
            <span v-else-if="partner">对照和价格已更新。</span>
            <span v-else>已新增 {{ importState.currentJob.value.committedRows }} 条{{ importState.selectedDefinition.value.label }}草稿。</span>
            <button
              type="button"
              :disabled="!canImport"
              data-testid="master-data-import-open-list"
              @click="emit('openList', importState.selectedDefinition.value.listKey)"
            >
              打开资料列表
            </button>
          </div>
        </section>

        <section class="import-section master-data-import-preview-card">
          <div class="master-data-import-card__head">
            <div>
              <h3>行预览与错误</h3>
              <p>Excel 行号与字段错误均来自服务端预检结果。</p>
            </div>
            <span v-if="importState.currentJob.value">第 {{ importState.previewPage.value }} 页 / 共 {{ importState.previewTotal.value }} {{ importState.currentJob.value.type.startsWith("bom") ? "组" : "行" }}</span>
          </div>
          <div v-if="importState.currentJob.value?.type.startsWith('bom')" class="bom-groups"
            :key="importState.currentJob.value.id + '-' + importState.previewPage.value">
            <p v-if="importState.currentJob.value.batchError" class="master-data-import-warning" data-testid="bom-batch-error">
              {{ importState.currentJob.value.batchError }}
            </p>
            <p v-if="!importState.bomGroups.value.length">
              {{ importState.currentJob.value.status === "COMMITTED" ? "已导入，请打开 BOM 维护查看草稿。" :
                importState.currentJob.value.status === "EXPIRED" ? "预检已过期，请重新上传。" :
                importState.currentJob.value.status === "FAILED" ? "导入失败，请重新预检。" : "暂无可预览的明细。" }}
            </p>
            <details v-for="group in importState.bomGroups.value" :key="group.code">
              <summary>
                <strong>{{ group.code || '缺少母件编码' }}</strong>
                <span v-if="group.next"> · V{{ group.next }}</span>
                <span v-else> · 版本无法确定</span>
                · {{ group.lines.length }} 行 · 错误 {{ group.errors }} · 告警 {{ group.warnings }}
              </summary>
              <div v-for="line in group.lines" :key="line.rowNo">
                第 {{ line.rowNo }} 行 · 子件 {{ line.payload.child }} · 用量 {{ line.payload.qty }} · 仓库 {{ line.payload.resolved || '未指定' }}
                <span v-for="field in ['code','child']" :key="field"
                  :title="[line.payload[field+'_vehicleDetails'],line.payload[field+'_oeDetails']].filter(Boolean).join('\n')">
                  <template v-if="line.payload[field+'_vehicleSummary'] || line.payload[field+'_oeSummary']">
                    · {{ field === 'code' ? '母件' : '子件' }}适配 {{ line.payload[field+'_vehicleSummary'] }} {{ line.payload[field+'_oeSummary'] }}
                  </template>
                </span>
                <span v-if="line.payload.warning" class="master-data-import-warning">{{ line.payload.warning }}</span>
                <span v-for="(error, index) in line.errors" :key="index" class="master-data-import-warning">{{ error.message }}</span>
              </div>
            </details>
          </div>
          <div v-else-if="partner" class="bom-groups price-lines">
            <p v-if="!importState.currentJob.value?.rows.length">
              {{ importState.currentJob.value?.status === 'COMMITTED' ? '已导入，可下载回执或打开资料列表。' :
                importState.currentJob.value?.status === 'EXPIRED' ? '预检已过期，请重新上传。' : '上传并预检后查看逐行价格和资料差异。' }}
            </p>
            <div v-for="line in importState.currentJob.value?.rows" :key="line.rowNo">
              第 {{ line.rowNo }} 行 · {{ line.businessCode }} / {{ line.payload.product }} / {{ line.payload.external }}
              <strong v-if="!line.valid">错误</strong>
              <template v-else>
                · {{ line.payload.kind === 'NEW' ? '新增' : line.payload.kind === 'PRICE_CHANGE' ? '调价' : '未变价' }}
                {{ line.payload.currency }} <template v-if="line.payload.oldPrice">{{ line.payload.oldPrice }} → </template>{{ line.payload.price }} {{ line.payload.deltaPercent }}
                · <template v-if="line.payload.oldTax">{{ line.payload.oldTax }} → </template>{{ line.payload.included === '是' ? '含税' : '未税' }} {{ line.payload.rate }}%
                <span v-if="line.payload.netComparison">未税比较 {{ line.payload.netComparison }}（{{ line.payload.netDeltaPercent }}）</span>
                <span v-if="line.payload.metadataChanged">资料变更 {{ line.payload.oldName }} → {{ line.payload.name }}，默认 {{ line.payload.oldPreferred }} → {{ line.payload.preferred }}</span>
                <span v-else>{{ line.payload.name }} · 默认 {{ line.payload.preferred }}</span>
                <span>原因 {{ line.payload.reason }}</span>
                <strong v-if="line.payload.requiresHighImpactConfirm === 'true'">需二次确认</strong>
              </template>
              <span v-for="(error,index) in line.errors" :key="index" class="master-data-import-warning">{{ error.message }}</span>
            </div>
          </div>
          <div v-else-if="special" class="bom-groups">
            <div v-for="line in importState.currentJob.value?.rows" :key="line.rowNo">
              第 {{ line.rowNo }} 行 · {{ line.businessCode }} {{ line.payload.nameZh }} {{ line.payload.nameEn }} {{ line.payload.oeNo }}
              <span v-for="(error,index) in line.errors" :key="index" class="master-data-import-warning">{{ error.message }} {{ error.value }}</span>
            </div>
          </div>
          <div v-else class="master-data-import-table-wrap">
            <TableCore fill-width
              :key="importState.currentJob.value?.id"
              kind="list"
              test-id="master-data-import-preview-table"
              filter-scope="本页 · "
              frame-class="vxe-wrap master-data-import-preview-table"
              inner-class="table-core-vxe-inner"
              table-class="vxe-table data-list-native-table"
              header-wrapper-class="vxe-table--header-wrapper body--wrapper"
              body-wrapper-class="vxe-table--body-wrapper body--wrapper"
              header-row-class="vxe-header--row"
              :columns="previewColumns"
              :rows="importState.previewRows.value"
              :row-key="previewRowKey"
              :row-class="previewRowClass"
              :row-attrs="previewRowAttrs"
              :cell-title="previewCellTitle"
            >
              <template #cell="{ row, column }">
                <span v-if="column.key === 'valid'" class="master-data-import-row-state" :class="row.valid ? 'valid' : 'invalid'">
                  {{ row.valid ? "可导入" : "错误" }}
                </span>
                <span v-else>{{ previewCellValue(row, column.key) }}</span>
              </template>
              <template #overlay>
                <div v-if="!importState.previewRows.value.length" class="list-state-panel">
                  {{ importState.jobLoading.value ? "正在加载预览…" : "完成服务端预检后在这里查看逐行结果。" }}
                </div>
              </template>
            </TableCore>
          </div>
          <div class="master-data-import-pagination">
            <button
              type="button"
              :disabled="!importState.canPreviousPreviewPage.value"
              data-testid="master-data-import-preview-previous"
              @click="importState.previousPreviewPage"
            >
              上一页
            </button>
            <button
              type="button"
              :disabled="!importState.canNextPreviewPage.value"
              data-testid="master-data-import-preview-next"
              @click="importState.nextPreviewPage"
            >
              下一页
            </button>
          </div>
        </section>
      </div>

      <aside class="import-section master-data-import-recent-card">
        <div class="master-data-import-card__head">
          <div>
            <h3>最近任务</h3>
            <p>仅显示当前账套、当前操作人的导入任务。</p>
          </div>
          <button
            type="button"
            :disabled="!canImport || importState.recentLoading.value"
            data-testid="master-data-import-recent-refresh"
            @click="importState.loadRecentJobs"
          >
            刷新
          </button>
        </div>
        <div class="master-data-import-recent-list">
          <button
            v-for="job in importState.recentJobs.value"
            :key="job.id"
            type="button"
            :disabled="!canImport || importState.busy.value"
            :data-testid="`master-data-import-recent-${job.id}`"
            @click="importState.openRecentJob(job)"
          >
            <span>
              <strong>{{ definitionLabel(job.type) }}</strong>
              <small>{{ job.fileName || "导入文件" }}</small>
            </span>
            <span>
              <em :class="`is-${jobStatusTone(job.status)}`">{{ jobStatusLabel(job.status) }}</em>
              <small>{{ formatDateTime(job.createdAt) }}</small>
            </span>
          </button>
          <div v-if="!importState.recentLoading.value && !importState.recentJobs.value.length" class="master-data-import-recent-empty">
            暂无导入任务。
          </div>
          <div v-if="importState.recentLoading.value" class="master-data-import-recent-empty">正在加载…</div>
        </div>
        <p
          v-if="importState.recentMessage.value"
          class="master-data-import-message"
          data-testid="master-data-import-recent-message"
        >
          {{ importState.recentMessage.value }}
        </p>
      </aside>
    </div>

    <SettingsDialog v-if="importState.confirmDialogOpen.value" class="settings-modal" label="确认导入" :busy="importState.committing.value" @close="importState.closeConfirmDialog" data-testid="master-data-import-confirm-dialog">
      <div
        ref="confirmDialogRef"
        class="import-confirm erp-settings-fields"
        aria-labelledby="master-data-import-confirm-title"
        aria-describedby="master-data-import-confirm-description"
        :aria-busy="importState.committing.value"
        tabindex="-1"
        @keydown="handleConfirmDialogKeydown"
      >
        <h3 id="master-data-import-confirm-title">确认导入{{ importState.selectedDefinition.value.label }}</h3>
        <p v-if="plan?.mode === 'REPLACE'" class="master-data-import-warning">确认按物料替换？将删除上述 {{ plan.differences.reduce((sum,d) => sum + d.removed.length,0) }} 条旧明细，再写入文件内容。此操作无法直接撤销。</p>
        <label v-if="summary?.requiresHighImpactConfirm" class="master-data-import-warning impact">
          <input v-model="importState.highImpactConfirmed.value" type="checkbox" required data-testid="price-high-impact"
            :disabled="importState.committing.value" />
          我已核对原价或未税价涨跌达到 20%、新设零价或零价转非零的记录，确认导入
        </label>
        <p v-if="summary">写入 {{ summary.added + summary.changed }} 条价格，修改 {{ summary.metadataChanged }} 条对照资料。</p>
        <p id="master-data-import-confirm-description">{{ importState.currentJob.value?.bomSummary }} 将处理 {{ importState.currentJob.value?.validRows ?? 0 }} 行，任一失败整批回滚。</p>
        <p>确认时服务端会重新校验编码与引用；预检通过不代表可以绕过实时校验。</p>
        <div class="settings-actions">
          <button
            ref="confirmCancelRef"
            type="button"
            :disabled="importState.workflowState.value === 'COMMITTING'"
            @click="importState.closeConfirmDialog"
          >
            取消
          </button>
          <button
            class="erp-settings-button" data-kind="confirm"
            type="button"
            :disabled="!importState.canConfirm.value || (summary?.requiresHighImpactConfirm && !importState.highImpactConfirmed.value) || importState.workflowState.value === 'COMMITTING'"
            data-testid="master-data-import-confirm-submit"
            @click="importState.submitConfirm"
          >
            {{ importState.workflowState.value === "COMMITTING" ? "正在导入…" : plan?.mode === "REPLACE" ? "确认替换" : "确认写入" }}
          </button>
        </div>
      </div>
    </SettingsDialog>

    <SettingsDialog v-if="importState.typeChangeDialogOpen.value" class="settings-modal" label="切换资料类型"  @close="importState.cancelTypeChange" data-testid="master-data-import-type-change-dialog">
      <div
        ref="typeChangeDialogRef"
        class="import-confirm erp-settings-fields"
        aria-labelledby="master-data-import-type-change-title"
        aria-describedby="master-data-import-type-change-description"
        tabindex="-1"
        @keydown="handleTypeChangeDialogKeydown"
      >
        <h3 id="master-data-import-type-change-title">切换资料类型</h3>
        <p id="master-data-import-type-change-description">当前文件或预检结果将被清除，旧任务令牌不再用于本次操作。</p>
        <div class="settings-actions">
          <button ref="typeChangeCancelRef" type="button" @click="importState.cancelTypeChange">取消</button>
          <button class="danger-action" type="button" data-testid="master-data-import-type-change-confirm" @click="importState.confirmTypeChange">清除并切换</button>
        </div>
      </div>
    </SettingsDialog>
  </section>
  </SettingsShell>
</template>

<script setup lang="ts">
import SettingsDialog from "../../../components/SettingsDialog.vue";
import SettingsShell from "../../../components/SettingsShell.vue";
import { displayTime } from "../../../components/list/displayLabels";
import FeedbackToast from "../../../components/FeedbackToast.vue";
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import DocumentCommandHeader from "../../../components/DocumentCommandHeader.vue";
import TableCore, { type TableCoreColumn } from "../../../components/table/TableCore.vue";
import type { MasterDataImportJobStatus } from "../../../services/masterDataImportApi";
import { isMasterDataImportType, masterDataImportDefinition, type MasterDataImportType } from "./importRegistry";
import { useMasterDataImport, type MasterDataImportPreviewDisplayRow } from "./useMasterDataImport";

const props = defineProps<{
  tenantName: string;
  accountSetCode: string;
  canImport: boolean;
  general: boolean;
  fitmentManage: boolean;
  customerManage: boolean;
  supplierManage: boolean;
}>();

const emit = defineEmits<{
  imported: [listKey:string];
  dirtyChange: [dirty: boolean];
  committingChange: [committing: boolean];
  openList: [listKey: string];
}>();

const importState = useMasterDataImport({
  initialType: props.general ? "productCategory" : props.customerManage ? "customerMaterialPrice" : props.supplierManage ? "supplierMaterialPrice" : props.fitmentManage ? "productVehicle" : undefined,
  canImport: () => props.canImport,
  onImported: key => emit("imported",key),
  onDirtyChange: (dirty) => emit("dirtyChange", dirty)
});
const partner = importState.partner;
const summary = computed(() => importState.currentJob.value?.partnerPrice);
const special = importState.fitment;
const plan = computed(() => importState.currentJob.value?.fitment);
const available = computed(() => importState.definitions.filter(d =>
  d.type === "customerMaterialPrice" ? props.customerManage :
  d.type === "supplierMaterialPrice" ? props.supplierManage : d.listKey === "product-fitment" ? props.fitmentManage : props.general));
const pageRef = ref<HTMLElement | null>(null);
const confirmDialogRef = ref<HTMLElement | null>(null);
const confirmCancelRef = ref<HTMLButtonElement | null>(null);
const typeChangeDialogRef = ref<HTMLElement | null>(null);
const typeChangeCancelRef = ref<HTMLButtonElement | null>(null);
let confirmReturnFocus: HTMLElement | null = null;
let typeChangeReturnFocus: HTMLElement | null = null;

const previewColumns: TableCoreColumn[] = [
  // 一条 Excel 记录可能展开为多个错误，原始行号也可用于筛选。
  { key: "rowNo", title: "Excel 行号", width: 118, minWidth: 80, align: "right" },
  { key: "businessCode", title: "业务编码", width: 150, minWidth: 110 },
  { key: "field", title: "字段", width: 130, minWidth: 100 },
  { key: "errorCode", title: "错误码", width: 168, minWidth: 120 },
  { key: "message", title: "信息", width: 260, minWidth: 180 },
  { key: "value", title: "原值", width: 160, minWidth: 110 },
  { key: "valid", title: "结果", width: 80, minWidth: 72, align: "center" }
];

defineExpose({
  clearSession: importState.clearSession,
  openForList: importState.openForList,
  notifyNavigationBlocked: importState.notifyNavigationBlocked
});

onBeforeUnmount(() => emit("committingChange", false));
watch(importState.committing, async (committing) => {
  emit("committingChange", committing);
  if (committing) {
    await nextTick();
    if (importState.committing.value) confirmDialogRef.value?.focus();
  }
}, { immediate: true, flush: "sync" });

watch(importState.confirmDialogOpen, async (open, wasOpen) => {
  if (open) {
    confirmReturnFocus = activeElement();
    await nextTick();
    if (importState.confirmDialogOpen.value) {
      (confirmCancelRef.value ?? confirmDialogRef.value)?.focus();
    }
    return;
  }
  if (wasOpen) {
    const returnTarget = confirmReturnFocus;
    confirmReturnFocus = null;
    await nextTick();
    restoreFocus(returnTarget, pageRef.value);
  }
});

watch(importState.typeChangeDialogOpen, async (open, wasOpen) => {
  if (open) {
    typeChangeReturnFocus = activeElement();
    await nextTick();
    if (importState.typeChangeDialogOpen.value) {
      (typeChangeCancelRef.value ?? typeChangeDialogRef.value)?.focus();
    }
    return;
  }
  if (wasOpen) {
    const returnTarget = typeChangeReturnFocus;
    typeChangeReturnFocus = null;
    await nextTick();
    restoreFocus(returnTarget, pageRef.value);
  }
});

function handleFileSelected(event: Event) {
  const input = event.target as HTMLInputElement;
  importState.selectFile(input.files?.[0] ?? null);
}

function handleTypeChange(event: Event) {
  const select = event.target as HTMLSelectElement;
  const type = select.value;
  if (isMasterDataImportType(type)) {
    importState.requestTypeChange(type);
  }
  void nextTick(() => {
    select.value = importState.selectedType.value;
  });
}

function handleConfirmDialogKeydown(event: KeyboardEvent) {
  if (event.key === "Escape" && !event.isComposing && event.keyCode !== 229) {
    event.preventDefault();
    event.stopPropagation();
    if (!importState.committing.value) importState.closeConfirmDialog();
    return;
  }
  trapDialogFocus(event, confirmDialogRef.value);
}

function handleTypeChangeDialogKeydown(event: KeyboardEvent) {
  if (event.key === "Escape" && !event.isComposing && event.keyCode !== 229) {
    event.preventDefault();
    event.stopPropagation();
    importState.cancelTypeChange();
    return;
  }
  trapDialogFocus(event, typeChangeDialogRef.value);
}

function trapDialogFocus(event: KeyboardEvent, dialog: HTMLElement | null) {
  if (event.key !== "Tab" || !dialog) return;
  const focusable = Array.from(dialog.querySelectorAll<HTMLElement>([
    "button:not([disabled])",
    "a[href]",
    "input:not([disabled])",
    "select:not([disabled])",
    "textarea:not([disabled])",
    "[tabindex]:not([tabindex='-1'])"
  ].join(","))).filter((element) => element.getAttribute("aria-hidden") !== "true");
  if (!focusable.length) {
    event.preventDefault();
    dialog.focus();
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const active = document.activeElement;
  if (event.shiftKey && (active === first || !dialog.contains(active))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
    event.preventDefault();
    first.focus();
  }
}

function activeElement() {
  return document.activeElement instanceof HTMLElement ? document.activeElement : null;
}

function restoreFocus(target: HTMLElement | null, fallback: HTMLElement | null) {
  const targetDisabled = target instanceof HTMLButtonElement && target.disabled;
  if (target?.isConnected && !targetDisabled) {
    target.focus();
    return;
  }
  fallback?.focus();
}

function definitionLabel(type: MasterDataImportType) {
  return masterDataImportDefinition(type).label;
}

function previewRowKey(row: MasterDataImportPreviewDisplayRow) {
  return row.key;
}

function previewRowClass(row: MasterDataImportPreviewDisplayRow) {
  return ["vxe-body--row", { "master-data-import-row-invalid": !row.valid }];
}

function previewRowAttrs(row: MasterDataImportPreviewDisplayRow) {
  return { "data-testid": `master-data-import-preview-row-${row.rowNo}` };
}

function previewCellValue(row: MasterDataImportPreviewDisplayRow, key: string) {
  return String(row[key as keyof MasterDataImportPreviewDisplayRow] ?? "");
}

function previewCellTitle(row: MasterDataImportPreviewDisplayRow, column: TableCoreColumn) {
  if (column.key === "valid") return row.valid ? "可导入" : "错误";
  return previewCellValue(row, column.key);
}

function jobStatusLabel(status: MasterDataImportJobStatus) {
  return {
    VALIDATED: "预检通过",
    INVALID: "预检不通过",
    COMMITTED: "已导入",
    STALE: "资料已变化",
    FAILED: "导入失败",
    EXPIRED: "已过期"
  }[status] ?? "未知状态待核对";
}

function jobStatusTone(status: MasterDataImportJobStatus) {
  if (status === "COMMITTED") return "audited";
  if (status === "VALIDATED") return "ready";
  return "danger";
}

function formatDateTime(value: string) {
  if (!value) return "—";
  return displayTime(value);
}
</script>

<style scoped>
.import-confirm label.impact { white-space:normal; }
.master-data-import-page { gap:0; }
.master-data-import-layout { flex:1; gap:0; }
.master-data-import-workspace { gap:0; }
.import-section { min-width:0; padding:10px 12px; border-bottom:1px solid #dfe6ed; overflow-wrap:anywhere; }
.master-data-import-recent-card, .master-data-import-summary-card { border-left:1px solid #dfe6ed; }
.master-data-import-card__head h3 { font-size:13px; }
.master-data-import-page :is(small,.master-data-import-hints,.master-data-import-card__head p,.master-data-import-summary span) { color:#465970; }
.master-data-import-summary > div { border:0; border-bottom:1px solid #e7edf3; background:white; min-height:36px; }
.master-data-import-summary strong { font-size:14px; }
.master-data-import-pagination { justify-content:flex-start; }
.master-data-import-page button:disabled { opacity:1; color:#465970; background:#f6f8fa; }
.master-data-import-summary-actions, .master-data-import-pagination { flex-wrap:wrap; }
.master-data-import-controls { grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr)); }

.bom-groups { max-height: 360px; overflow: auto; overflow-wrap: anywhere; }
.price-lines > div { padding: 8px; border-bottom: 1px solid #dae3ed; line-height: 1.6; }
.price-lines strong { margin-left: 8px; color: #9c4300; }
.bom-groups summary { padding: 8px; cursor: pointer; background: #f3f7fb; border-bottom: 1px solid #dae3ed; }
.bom-groups details div { padding: 6px 24px; }
.bom-groups span { margin-left: 8px; }
</style>
