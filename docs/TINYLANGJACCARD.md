# 内置模型 TinyLangJaccard

`server_url = builtin` 时使用内置模型，不联网、不需要 API Key，也不消耗 token。
它是 Windows 版 `qqpilot5/src/tiny_lang_jaccard.rs` 的 TypeScript 移植，代码在
[src/builtin.ts](../src/builtin.ts)。

## 数据集

默认数据集是 [data/datasetTiny.json](../data/datasetTiny.json)，来自 Windows 版，
共 **2954** 条问答对，格式是 JSON 对象：

```json
{
  "问题一": "回答一",
  "问题二": "回答二"
}
```

数据集改写自 [沐雪（中文角色扮演）训练集](https://modelscope.cn/datasets/Moemuu/Muice-Dataset)，
使用 CC-BY-NC-4.0 许可证。如果基于源码修改发布并改为付费模式，需要向
[数据集原作者](https://modelscope.cn/profile/Moemuu)取得商业授权，或更换数据集。

## 算法

1. 首次使用内置模型时把 JSON 全部载入内存；
2. 取本轮聊天里最后一条**非自己发送的、非空的文本消息**；
3. 把输入和每个问题的字符转换成集合，计算字符集合的 Jaccard 相似度：

   ```text
   相似度 = |输入字符集 ∩ 问题字符集| / |输入字符集 ∪ 问题字符集|
   ```

4. 返回相似度最高的问题对应的答案；相似度相同时保留 JSON 中的先后顺序（只有严格大于
   才替换最佳匹配）；
5. 没有阈值：即使相似度很低，也会返回最接近的那条答案。没有非自己的文本消息时不会
   生成内置回复。

它是按字符集合匹配的“复读/相似问句”模型，不是语义模型；适合作为不联网的兜底回复，
不适合需要上下文推理的场景。

## 配置

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `server_url` | `builtin` | 选择内置模型 |
| `dataset_path` | `data/datasetTiny.json` | 数据集路径；相对路径先按配置目录查找，再按当前工作目录查找 |

例如把数据集放进配置目录并使用另一个文件：

```ini
server_url = builtin
dataset_path = my_dataset.json
```

如果设置了 `dataset_path` 但文件不存在，或者 JSON 不是 `{"问题":"回答"}` 对象、答案不是
字符串，程序会报错。内置模型忽略 `modelname`、`isvisionmodel` 和 API 相关配置，也不会处理
模型响应附件；但 `max_output`、逐字输出、图片随机发送等发送侧选项仍然生效。

如果想使用真正的 LLM，请把 `server_url` 改为 `ollama` 或自定义 Chat Completion API，见
[各配置项用法](OPTIONS.md)。
