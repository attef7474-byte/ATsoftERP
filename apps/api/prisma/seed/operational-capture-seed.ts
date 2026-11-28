import { PrismaClient } from '@prisma/client';
import { businessDate } from '../../src/modules/factory/production-analytics/production-monitoring.util';
import { OPERATIONAL_CAPTURE_PERMISSIONS } from '../../src/modules/factory/operational-capture/operational-capture.permissions';
import { syncPermissionKeys } from './permission-sync';

type Field = [string, string, string, string];
type Section = [string, string, string, Field[]];
type Counter = [string, string, string, string, string, string, string | null];
type Starter = [string, string, string, Section[], Counter[]];
const UNIT_DEFINITIONS: Record<string, [string, string, string]> = {
  "CELSIUS": [
    "درجة مئوية",
    "Degree Celsius",
    "°C"
  ],
  "BAR": [
    "بار",
    "Bar",
    "bar"
  ],
  "MM": [
    "مليمتر",
    "Millimetre",
    "mm"
  ],
  "PERCENT": [
    "نسبة مئوية",
    "Percent",
    "%"
  ],
  "BAG_MIN": [
    "كيس في الدقيقة",
    "Bags per minute",
    "bag/min"
  ],
  "G": [
    "غرام",
    "Gram",
    "g"
  ],
  "KG": [
    "كيلوغرام",
    "Kilogram",
    "kg"
  ],
  "KG_H": [
    "كيلوغرام في الساعة",
    "Kilograms per hour",
    "kg/h"
  ],
  "RPM": [
    "دورة في الدقيقة",
    "Revolutions per minute",
    "rpm"
  ],
  "BAG": [
    "كيس",
    "Bag",
    "bag"
  ],
  "MIN": [
    "دقيقة",
    "Minute",
    "min"
  ],
  "H": [
    "ساعة",
    "Hour",
    "h"
  ],
  "V": [
    "فولت",
    "Volt",
    "V"
  ],
  "A": [
    "أمبير",
    "Ampere",
    "A"
  ],
  "HZ": [
    "هرتز",
    "Hertz",
    "Hz"
  ],
  "KW": [
    "كيلوواط",
    "Kilowatt",
    "kW"
  ],
  "KVA": [
    "كيلوفولت أمبير",
    "Kilovolt-ampere",
    "kVA"
  ],
  "KVAR": [
    "كيلوفار",
    "Kilovolt-ampere reactive",
    "kvar"
  ],
  "KWH": [
    "كيلوواط ساعة",
    "Kilowatt-hour",
    "kWh"
  ],
  "L": [
    "لتر",
    "Litre",
    "L"
  ]
};
const STARTERS: Starter[] = [
  ["PACKAGING", "التغليف", "Packaging", [
    ["OPERATING", "معاملات التشغيل", "Operating parameters", [
      ["HORIZONTAL_SEAL_TEMPERATURE","حرارة اللحام الأفقي","Horizontal sealing temperature","CELSIUS"],
      ["VERTICAL_SEAL_TEMPERATURE","حرارة اللحام العمودي","Vertical sealing temperature","CELSIUS"],
      ["AIR_PRESSURE","ضغط الهواء","Air pressure","BAR"],
      ["JAW_ADVANCE","تقدم الفك","Jaw advance","MM"],
      ["JAW_SPEED","سرعة الفك","Jaw speed","PERCENT"],
      ["FILM_PULL_SPEED","سرعة سحب الفيلم","Film pull speed","PERCENT"],
      ["MACHINE_SPEED","سرعة الماكينة","Machine speed","PERCENT"],
      ["BAGS_PER_MINUTE","الأكياس في الدقيقة","Bags per minute","BAG_MIN"],
      ["MAIN_VIBRATOR","الهزاز الرئيسي","Main vibrator","PERCENT"],
      ["LINEAR_VIBRATOR","الهزاز الخطي","Linear vibrator","PERCENT"],
      ["FILTER","المرشح","Filter","TEXT"],
      ["AFC","إعداد AFC","AFC setting","TEXT"],
      ["EFC","إعداد EFC","EFC setting","TEXT"],
    ]],
    ["QUALITY", "الجودة", "Quality", [
      ["SEAL_QUALITY","جودة اللحام","Seal quality","QUALITY"],
      ["TARGET_PACKAGE_WEIGHT","وزن العبوة المستهدف","Target package weight","G"],
      ["ACTUAL_PACKAGE_WEIGHT","وزن العبوة الفعلي","Actual package weight","G"],
      ["WEIGHT_DEVIATION","انحراف الوزن","Weight deviation","G"],
      ["WEIGHT_QUALITY","جودة الوزن","Weight quality","QUALITY"],
    ]],
  ], [
    ["TOTAL","العدد الكلي","Total","BAG","PRODUCTION","CUMULATIVE",null],
    ["FILLED","الممتلئ","Filled","BAG","PRODUCTION","CUMULATIVE","TOTAL"],
    ["GOOD","الجيد","Good","BAG","PRODUCTION","CUMULATIVE","TOTAL"],
    ["REJECT","المرفوض","Rejected","BAG","PRODUCTION","CUMULATIVE","TOTAL"],
    ["WASTE","الهدر","Waste mass","KG","PRODUCTION","INTERVAL",null],
  ]],
  ["MANUFACTURING", "التصنيع", "Manufacturing", [
    ["OPERATING", "معاملات التشغيل", "Operating parameters", [
      ["TEMPERATURE_ZONE_1","حرارة المنطقة 1","Zone 1 temperature","CELSIUS"],
      ["TEMPERATURE_ZONE_2","حرارة المنطقة 2","Zone 2 temperature","CELSIUS"],
      ["TEMPERATURE_ZONE_3","حرارة المنطقة 3","Zone 3 temperature","CELSIUS"],
      ["EXTRUDER_TEMPERATURE","حرارة الباثق","Extruder temperature","CELSIUS"],
      ["OVEN_TEMPERATURE","حرارة الفرن","Oven temperature","CELSIUS"],
      ["PRODUCT_FLOW","تدفق المنتج","Product flow","KG_H"],
      ["FLAVOR_FLOW","تدفق النكهة","Flavor flow","KG_H"],
      ["MACHINE_SPEED","سرعة الماكينة","Machine speed","RPM"],
    ]],
    ["QUALITY", "الجودة", "Quality", [
      ["PRODUCT_WEIGHT","وزن المنتج","Product weight","G"],
      ["COLOUR","اللون","Colour","QUALITY"],
      ["TEXTURE","القوام","Texture","QUALITY"],
      ["CRISPNESS","القرمشة","Crispness","QUALITY"],
      ["SHAPE","الشكل","Shape","QUALITY"],
      ["GENERAL_QUALITY","الجودة العامة","General quality","QUALITY"],
    ]],
  ], [
    ["PRODUCED_QTY","الإنتاج","Produced quantity","KG","PRODUCTION","INTERVAL",null],
    ["GOOD_QTY","الجيد","Good quantity","KG","PRODUCTION","INTERVAL","PRODUCED_QTY"],
    ["REJECT_QTY","المرفوض","Rejected quantity","KG","PRODUCTION","INTERVAL","PRODUCED_QTY"],
    ["WASTE_QTY","الهدر","Waste quantity","KG","PRODUCTION","INTERVAL",null],
  ]],
  ["MIXING", "التحضير والخلط", "Preparation and mixing", [
    ["OPERATING", "الخلط", "Mixing", [
      ["MIXING_TIME","مدة الخلط","Mixing time","MIN"],
      ["WEIGHT","الوزن","Weight","KG"],
    ]],
    ["QUALITY", "الجودة", "Quality", [
      ["MIX_QUALITY","جودة الخليط","Mix quality","QUALITY"],
    ]],
  ], [

  ]],
  ["GENERATOR", "المولدات", "Generators", [
    ["ELECTRICAL", "القراءات الكهربائية", "Electrical readings", [
      ["VOLTAGE_L1_L2","الجهد L1_L2","Voltage L1–L2","V"],
      ["VOLTAGE_L2_L3","الجهد L2_L3","Voltage L2–L3","V"],
      ["VOLTAGE_L3_L1","الجهد L3_L1","Voltage L3–L1","V"],
      ["CURRENT_L1","التيار L1","Current L1","A"],
      ["CURRENT_L2","التيار L2","Current L2","A"],
      ["CURRENT_L3","التيار L3","Current L3","A"],
      ["FREQUENCY","التردد","Frequency","HZ"],
      ["ACTIVE_POWER","القدرة الفعلية","Active power","KW"],
      ["APPARENT_POWER","القدرة الظاهرية","Apparent power","KVA"],
      ["REACTIVE_POWER","القدرة غير الفعالة","Reactive power","KVAR"],
      ["POWER_FACTOR","معامل القدرة","Power factor","RATIO"],
    ]],
    ["ENGINE", "المحرك", "Engine", [
      ["RPM","سرعة المحرك","Engine speed","RPM"],
      ["OIL_PRESSURE","ضغط الزيت","Oil pressure","BAR"],
      ["COOLANT_TEMPERATURE","حرارة سائل التبريد","Coolant temperature","CELSIUS"],
      ["BATTERY_VOLTAGE","جهد البطارية","Battery voltage","V"],
      ["OPERATING_STATE","حالة التشغيل","Operating state","STATE"],
    ]],
    ["FUEL", "الوقود", "Fuel", [
      ["FUEL_LEVEL","مستوى الوقود","Fuel level","PERCENT"],
      ["FUEL_CONSUMPTION","استهلاك الوقود","Fuel consumption","L"],
    ]],
    ["ALARMS", "الإنذارات", "Alarms", [
      ["ALARM","إنذار","Alarm","TEXT"],
      ["FAULT","عطل","Fault","TEXT"],
    ]],
  ], [
    ["RUNNING_HOURS","ساعات التشغيل","Running hours","H","DURATION","CUMULATIVE",null],
    ["DIESEL_METER","عداد الديزل","Diesel meter","L","FUEL","CUMULATIVE",null],
  ]],
  ["SOLAR", "الطاقة الشمسية", "Solar energy", [
    ["PV", "الألواح الشمسية", "PV", [
      ["PV_VOLTAGE","جهد الألواح","PV voltage","V"],
      ["PV_CURRENT","تيار الألواح","PV current","A"],
      ["PV_POWER","قدرة الألواح","PV power","KW"],
    ]],
    ["INVERTER", "العاكس", "Inverter", [
      ["AC_VOLTAGE","جهد العاكس المتردد","Inverter AC voltage","V"],
      ["INVERTER_CURRENT","تيار العاكس","Inverter current","A"],
      ["INVERTER_POWER","قدرة العاكس","Inverter power","KW"],
    ]],
    ["BATTERY", "البطارية", "Battery", [
      ["BATTERY_VOLTAGE","جهد البطارية","Battery voltage","V"],
      ["BATTERY_CURRENT","تيار البطارية","Battery current","A"],
      ["BATTERY_SOC","نسبة شحن البطارية","Battery state of charge","PERCENT"],
      ["BATTERY_TEMPERATURE","حرارة البطارية","Battery temperature","CELSIUS"],
    ]],
    ["ENERGY", "الطاقة", "Energy", [
      ["ENERGY_TODAY","طاقة اليوم","Energy today","KWH"],
      ["GRID_IMPORT","طاقة مستوردة من الشبكة","Grid import","KWH"],
      ["GRID_EXPORT","طاقة مصدرة للشبكة","Grid export","KWH"],
      ["GENERATOR_INPUT","طاقة المولد","Generator input","KWH"],
      ["SOLAR_PRODUCTION","إنتاج الطاقة الشمسية","Solar production","KWH"],
      ["LOAD_CONSUMPTION","استهلاك الأحمال","Load consumption","KWH"],
    ]],
    ["ALARMS", "الإنذارات", "Alarms", [
      ["ALARM","إنذار","Alarm","TEXT"],
      ["FAULT","عطل","Fault","TEXT"],
    ]],
  ], [
    ["ENERGY_TOTAL","الطاقة التراكمية","Total energy","KWH","ENERGY","CUMULATIVE",null],
  ]],
];

export async function seedOperationalCapture(prisma: PrismaClient, options?: { branchId?: string; actorId?: string }) {
  const role = await prisma.role.findUniqueOrThrow({ where: { code: 'SUPER_ADMIN' } });
  await syncPermissionKeys(prisma, OPERATIONAL_CAPTURE_PERMISSIONS);
  const permissions = await prisma.permission.findMany({ where: { key: { in: OPERATIONAL_CAPTURE_PERMISSIONS.map(permission => permission.key) } } });
  for (const permission of permissions) {
    await prisma.rolePermission.upsert({ where: { roleId_permissionId: { roleId: role.id, permissionId: permission.id } },
      update: {}, create: { roleId: role.id, permissionId: permission.id } });
  }
  const code = 'PRODUCTION_OPERATIONAL_CAPTURE';
  await prisma.numberSequence.upsert({ where: { code }, update: {}, create: {
    code, name: 'Production Operational Capture', operationName: 'Production Operational Capture', modelName: 'OperationalCaptureRecord',
    domain: 'production', prefix: 'OPC-', padding: 7, scope: 'GLOBAL', resetPolicy: 'NEVER', status: 'ACTIVE',
  } });
  // Scope starter configuration to an explicitly selected branch and active administrator.
  if (!options?.branchId || !options.actorId) return { starters: 0 };
  const actor = await prisma.user.findFirstOrThrow({
    where: { id: options.actorId, deletedAt: null, status: 'ACTIVE', roles: { some: { roleId: role.id } } },
  });
  const branch = await prisma.branch.findFirstOrThrow({
    where: { id: options.branchId, deletedAt: null, status: 'ACTIVE', company: { deletedAt: null, status: 'ACTIVE' } },
  });
  const owned = { companyId: branch.companyId, branchId: branch.id };
  const asOf = new Date(businessDate(new Date()));
  return prisma.$transaction(async tx => {
    const units = new Map<string, { id: string; code: string; symbol: string | null }>();
    let count = 0;
    const getUnit = async (key: string) => {
      const existing = units.get(key);
      if (existing) return existing;
      const unitDefinition = UNIT_DEFINITIONS[key];
      if (!unitDefinition) return undefined;
      const [nameAr, nameEn, symbol] = unitDefinition;
      const exact = await tx.unit.findUnique({ where: { code: key } });
      const aliases = exact ? [exact] : (await tx.unit.findMany({ where: { symbol, isActive: true }, take: 16 }))
        .filter(row => row.symbol === symbol);
      if (aliases.length > 1 || aliases.some(row => !row.isActive || (row.symbol && row.symbol !== symbol))) {
        throw new Error('Resolve ambiguous or inactive canonical unit ' + key);
      }
      const unit = aliases[0] ?? await tx.unit.create({ data: { code: key, nameAr, nameEn, symbol } });
      units.set(key, unit);
      return unit;
    };
    for (const [categoryCode, nameAr, nameEn, sections, counters] of STARTERS) {
      const templateCode = 'STARTER_' + categoryCode;
      if (await tx.operationalCaptureTemplate.findFirst({ where: { ...owned, code: templateCode } })) continue;
      const category = await tx.operationType.upsert({
        where: { code: categoryCode }, update: {}, create: { code: categoryCode, name: nameEn },
      });
      const template = await tx.operationalCaptureTemplate.create({ data: { ...owned, code: templateCode } });
      const version = await tx.operationalCaptureVersion.create({ data: {
        templateId: template.id, version: 1, categoryId: category.id, scopeKey: 'GENERAL',
        nameAr, nameEn, effectiveFrom: asOf, createdById: actor.id,
      } });
      for (const [sIndex, [code, nameAr, nameEn, fields]] of sections.entries()) {
        const section = await tx.operationalCaptureSection.create({ data: {
          versionId: version.id, code, nameAr, nameEn, displayOrder: sIndex,
        } });
        for (const [fIndex, [code, nameAr, nameEn, kindOrUnit]] of fields.entries()) {
          const unit = await getUnit(kindOrUnit);
          const options = kindOrUnit === 'QUALITY' ? [['GOOD', 'جيد', 'Good'], ['ACCEPTABLE', 'مقبول', 'Acceptable'], ['POOR', 'ضعيف', 'Poor']]
            : kindOrUnit === 'STATE' ? [['RUNNING', 'يعمل', 'Running'], ['STOPPED', 'متوقف', 'Stopped']] : [];
          const kind = kindOrUnit === 'TEXT' ? 'TEXT' : options.length ? 'SELECT' : 'DECIMAL';
          await tx.operationalCaptureField.create({ data: {
            versionId: version.id, sectionId: section.id, code, nameAr, nameEn, kind, isQuality: section.code === 'QUALITY',
            unitId: unit?.id, unitCode: unit?.code, unitLabel: unit?.symbol ?? unit?.code,
            displayOrder: fIndex, precision: kind === 'DECIMAL' ? 3 : 0,
            options: { createMany: { data: options.map(([code, nameAr, nameEn], displayOrder) => ({ code, nameAr, nameEn, displayOrder })) } },
          } });
        }
      }
      const definitions = [];
      for (const [displayOrder, [code, nameAr, nameEn, unitKey, kind, mode, ceilingCode]] of counters.entries()) {
        const unit = await getUnit(unitKey);
        if (!unit) throw new Error('Missing canonical counter unit ' + unitKey);
        definitions.push({ versionId: version.id, code, nameAr, nameEn, unitId: unit.id, unitCode: unit.code, unitLabel: unit.symbol ?? unit.code,
          kind, mode, ceilingCode, displayOrder, precision: unitKey === 'BAG' ? 0 : 3 });
      }
      if (definitions.length) await tx.operationalCaptureCounter.createMany({ data: definitions });
      await tx.auditLog.create({ data: {
        userId: actor.id, action: 'SEED_TEMPLATE_DRAFT', entity: 'OperationalCaptureVersion', entityId: version.id,
        details: JSON.stringify({ schemaVersion: 1, scope: owned, actor: { userId: actor.id }, next: { templateCode, version: 1, status: 'DRAFT' } }),
      } });
      count++;
    }
    return { starters: count };
  }, { timeout: 30000, isolationLevel: 'Serializable' });
}
