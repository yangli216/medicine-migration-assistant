-- 只读核对：请在本次迁移连接的目标库执行，无 INSERT / UPDATE / DELETE。
-- 结果判读：
-- 1. id_cstmg 为截图所选主键且 na_cstmg 有值：归并关系已落库，继续查新系统列表返回/显示。
-- 2. id_cstmg 为空或不同：对照本次迁移历史的 normalizedData.idCstmg 和复用/跳过审计。
-- 3. id_cstmg 非空但 matched_id_cstmg 为空：核对目标库、租户和归并记录存在性。
-- 已成功迁移的记录不会因为修改映射而被增量模式自动改写，请先核对结果再决定修复方式。
-- 同时按通用名和商品名定位，避免维护列表展示的是商品名。
SELECT med.id_tet,
       med.id_med,
       med.na_med,
       pro.id_med_pro,
       pro.na_med_pro,
       med.sd_med,
       med.id_cstmg,
       cost.id_cstmg AS matched_id_cstmg,
       cost.na_cstmg,
       cost.fg_active AS cost_active
FROM hi_bd_med med
LEFT JOIN hi_bd_med_pro pro
       ON pro.id_med = med.id_med AND pro.id_tet = med.id_tet
LEFT JOIN hi_bd_cstmg cost
       ON cost.id_cstmg = med.id_cstmg AND cost.id_tet = med.id_tet
WHERE med.na_med IN ('测试医用诊疗', '测试物资耗材')
   OR pro.na_med_pro IN ('测试医用诊疗', '测试物资耗材')
ORDER BY med.id_tet, med.na_med, pro.id_med_pro;

-- 截图中选择的“材料费”，核对其存在性、租户和启用状态。
SELECT id_tet, id_cstmg, na_cstmg, fg_active
FROM hi_bd_cstmg
WHERE id_cstmg = '6ae095f8b16e4b0001bab358';
