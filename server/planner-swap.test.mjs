import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { pantryTerms, pantryCatalogIds, coreFoods } from './agents/food-catalog.mjs'
import { compileMeal, compilePlan, validatePlanRequest } from './agents/meal-planner.mjs'
import { createPlannerHandlers } from './planner-route.mjs'

test('pantry splits Arabic lists without splitting compound names', () => {
  assert.deepEqual(pantryTerms('رز، أرز, خبز قمح كامل\nصدر دجاج  بيض'), ['rice', 'bread', 'chicken', 'egg'])
  assert.deepEqual(pantryCatalogIds('') , { ids: [], unknown: [] })
  assert.deepEqual(pantryTerms('مكون  غير معروف'), ['مكون غير معروف'])
  assert.throws(() => validatePlanRequest({ mode:'daily', mainMeals:1, snacks:0, timezone:'Asia/Riyadh', pantryOnly:true }), { status:422 })
})

test('swaps a signed draft without writing it, recalculates one day, and undoes the swap', async () => {
  const day = '2026-11-22'
  const clock = new Date(day + 'T10:00:00Z')
  const profile = { age:30, height:175, weight:75, sex:'male', activity:1.55, goal:'maintain', preferences:'', allergies:'',
    savedTargets:{ calories:2000, protein:120, carbs:230, fat:62 } }
  const original = compileMeal(['بيض وأرز', [['egg',100],['rice',140]]], 'breakfast', coreFoods)
  const option = compileMeal(['شوفان وبيض', [['oats',70],['egg',100]]], 'breakfast', coreFoods)
  const dinner = compileMeal(['دجاج', [['chicken',190]]], 'dinner', coreFoods)
  const plan = { mode:'daily', days:[{ date:day, meals:[original,dinner], totals:original.nutrition }], totals:original.nutrition,
    notes:[], constraints:{ pantryOnly:true, pantryIds:['egg','rice','oats','chicken'] } }
  let writes = 0
  const remote = createServer((req, res) => {
    if (req.url.includes('/meal_plans') && req.method !== 'GET') writes++
    res.end(JSON.stringify(req.url.includes('fitbite_account_timezone') ? 'Asia/Riyadh' : []))
  })
  remote.listen(0, '127.0.0.1')
  await once(remote, 'listening')
  const config = { url:'http://127.0.0.1:' + remote.address().port, publishableKey:'fixture' }
  try {
    const planner = createPlannerHandlers({ verifySession: async (_, token) => token, now:()=>clock, draftSecret:'test',
      loadProfile:async()=>profile, generate:async()=>plan,
      editor:{ propose:async (_, constraints, meal, ids) => {
        assert.equal(constraints.pantryOnly,true)
        assert.equal(meal.slot,'breakfast')
        if (ids) assert.deepEqual(ids,['oats','egg'])
        return { meal:option }
      } },
    })
    const draft = await planner.create(config,'alice',{ action:'preview', mode:'daily', mainMeals:2, snacks:0, timezone:'Asia/Riyadh' })
    const request = { date:day, slot:'breakfast', draft }
    await assert.rejects(planner.editMeal(config,'bob',{ ...request, action:'swap' }), { status:422 })
    await assert.rejects(planner.editMeal(config,'alice',{ ...request, action:'swap', ingredients:'موز' }), { status:422 })
    await planner.editMeal(config,'alice',{ ...request, action:'swap' })
    const ticket = await planner.editMeal(config,'alice',{ ...request, action:'swap', ingredients:'شوفان، بيض' })
    const swapped = await planner.editMeal(config,'alice',{ ...request, action:'apply-swap', ticket })
    assert.deepEqual(swapped.plan.days[0].meals[1], dinner)
    for (const metric of ['calories','protein','carbs','fat']) {
      assert.equal(swapped.plan.days[0].totals[metric], Math.round((option.nutrition[metric] + dinner.nutrition[metric])*10)/10)
    }
    const restored = await planner.editMeal(config,'alice',{ ...request, draft:swapped, action:'apply-swap', ticket:swapped.undo })
    assert.deepEqual(restored.plan.days[0].meals,[original,dinner])
    assert.equal(writes,0)
  } finally { await new Promise((resolve)=>remote.close(resolve)) }
})

test('strict plan rejects insufficient portions and ingredients outside the catalog', () => {
  const targets ={calories:2000,protein:120,carbs:245,fat:60}
  const options ={mode:'daily',mainMeals:1,snacks:0,pantryOnly:true,pantry:'تفاح'}
  const ctx ={today:'2026-11-22',targets}
  assert.throws(()=>compilePlan({days:[[['تفاح',[['apple',100]]]]]},ctx,options,{apple:coreFoods.apple}),{status:422})
  assert.throws(()=>compilePlan({days:[[['تفاح',[['olive',100]]]]]},ctx,options,{apple:coreFoods.apple}),{status:502})
})

test('only a live current plan can update a saved meal and no intake endpoint is called', async () => {
  const now = new Date('2026-11-22T10:00:00Z')
  const id = '00000000-0000-4000-8000-000000000023'
  const first = compileMeal(['بيض', [['egg',100]]], 'breakfast', coreFoods)
  const second = compileMeal(['شوفان', [['oats',70]]], 'breakfast', coreFoods)
  const days = ['2026-11-21','2026-11-22'].map((date) => ({date,meals:[first],totals:first.nutrition}))
  let stored={id,revision:0,plan:{mode:'weekly',days,totals:first.nutrition,notes:[]}}
  let writes=0
  const remote=createServer(async (req,res)=>{
    const path=new URL(req.url,'http://localhost')
    const json=(body)=>res.end(JSON.stringify(body))
    if(path.pathname.endsWith('fitbite_account_timezone'))return json('Asia/Riyadh')
    assert.match(path.pathname,/meal_plans$/)
    assert.equal(path.searchParams.get('user_id'),'eq.alice')
    if(req.method==='GET')return json([stored])
    assert.equal(req.method,'PATCH')
    assert.equal(path.searchParams.get('revision'),'eq.'+stored.revision)
    const chunks=[]
    for await(const chunk of req) chunks.push(chunk)
    stored={...stored,...JSON.parse(Buffer.concat(chunks).toString())}
    writes++
    return json([stored])
  })
  remote.listen(0,'127.0.0.1')
  await once(remote,'listening')
  const config={url:'http://127.0.0.1:'+remote.address().port,publishableKey:'fixture'}
  try {
    const planner=createPlannerHandlers({verifySession:async()=> 'alice',now:()=>now,draftSecret:'test',
      loadProfile:async()=>({}),editor:{propose:async()=>({meal:second})}})
    const inputs={planId:id,date:'2026-11-22',slot:'breakfast'}
    await assert.rejects(planner.editMeal(config,'alice',{...inputs,action:'swap',date:'2026-11-21'}),{status:422})
    const ticket=await planner.editMeal(config,'alice',{...inputs,action:'swap'})
    assert.equal(writes,0)
    const saved=await planner.editMeal(config,'alice',{...inputs,action:'apply-swap',ticket})
    assert.deepEqual(saved.plan.days[0],days[0])
    assert.deepEqual(saved.plan.days[1].meals,[second])
    await assert.rejects(planner.editMeal(config,'alice',{...inputs,action:'apply-swap',ticket}),{status:409})
    const restored=await planner.editMeal(config,'alice',{...inputs,action:'apply-swap',ticket:saved.undo})
    assert.deepEqual(restored.plan.days[1].meals,[first])
    assert.equal(writes,2)
  } finally {await new Promise(resolve=>remote.close(resolve))}
})

test('deleting the current plan never promotes an older proposal or touches the intake log', async () => {
  const active='00000000-0000-4000-8000-000000000031'
  const old='00000000-0000-4000-8000-000000000032'
  const other='00000000-0000-4000-8000-000000000033'
  const rows=[{id:active, owner:'alice',revision:1,plan:{ days:[{date:'2026-11-22'}] }},
    {id:old, owner:'alice',revision:0,plan:{ days:[{date:'2026-11-22'}] }},
    {id:other,owner:'bob',revision:0,plan:{}}]
  const changes=[]
  const remote=createServer(async (req,res)=>{
    const path=new URL(req.url,'http://localhost')
    assert.equal(path.pathname,'/rest/v1/meal_plans')
    const owner=path.searchParams.get('user_id').slice(3)
    const json=(body)=>res.end(JSON.stringify(body))
    if(req.method==='GET')return json(rows.filter(row=>row.owner===owner).slice(0,2))
    const id=path.searchParams.get('id').slice(3)
    const index=rows.findIndex(row=>row.owner===owner&&row.id===id)
    if(index<0)return json([])
    changes.push([req.method,id])
    if(req.method==='DELETE')return json(rows.splice(index,1))
    const body=[]
    for await(const chunk of req)body.push(chunk)
    rows[index]={...rows[index],...JSON.parse(Buffer.concat(body).toString())}
    return json([rows[index]])
  })
  remote.listen(0,'127.0.0.1')
  await once(remote,'listening')
  const config={url:'http://127.0.0.1:'+remote.address().port,publishableKey:'fixture'}
  const planner=createPlannerHandlers({verifySession:async(_,token)=>token})
  try {
    await assert.rejects(planner.remove(config,'alice',other,true),{status:404})
    assert.deepEqual(await planner.remove(config,'alice',active,true),{id:active,archived:old})
    assert.equal(rows.find(row=>row.id===old).plan.superseded,true)
    assert.deepEqual(rows.find(row=>row.id===old).plan.days,[{date:'2026-11-22'}])
    assert.deepEqual(changes,[['PATCH',old],['DELETE',active]])
    await assert.rejects(planner.remove(config,'alice',active,true),{status:404})
    assert.ok(rows.some(row=>row.id===other))
  } finally {await new Promise(resolve=>remote.close(resolve))}
})

test('common groups are recognized and require a specific ingredient for strict matching', () => {
  const parsed=pantryCatalogIds('مكسرات، خضار، بيض')
  assert.deepEqual(parsed.ids,['egg'])
  assert.deepEqual(parsed.unknown,[])
  assert.equal(parsed.groups.length,2)
  assert.ok(parsed.groups[1].ids.includes('tomato'))
})
